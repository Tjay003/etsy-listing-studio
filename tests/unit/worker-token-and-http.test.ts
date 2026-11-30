import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  WORKER_TOKEN_PREFIX,
  createWorkerToken,
  generateWorkerToken,
  hashWorkerToken,
  listWorkerTokens,
  verifyWorkerToken,
} from "@/services/worker-token-service";
import { parseArgs, runHttpWorker, type CommandExecutor } from "@/cli/worker";
import { getApiAuthContext } from "@/lib/api-auth";
import { buildStandaloneWorkerScript } from "@/lib/standalone-worker-script";
import type { Db } from "@/services/errors";

function createMockDb(options: {
  tokenRow?: { id: string; workspace_id: string; revoked_at: string | null } | null;
  workspaceRow?: { id: string; owner_id: string } | null;
  shopProfiles?: Array<{ id: string }>;
  listedTokens?: Array<Record<string, unknown>>;
}) {
  const selectSpy = vi.fn();
  const updateSpy = vi.fn();

  const db = {
    from: vi.fn((table: string) => {
      if (table === "workspace_worker_tokens") {
        return {
          select: vi.fn((cols: string) => {
            selectSpy(table, cols);
            return {
              eq: vi.fn(() => ({
                is: vi.fn(() => ({
                  maybeSingle: vi.fn(async () => ({
                    data: options.tokenRow ?? null,
                    error: null,
                  })),
                })),
                order: vi.fn(async () => ({
                  data: options.listedTokens ?? [],
                  error: null,
                })),
              })),
            };
          }),
          insert: vi.fn(() => ({
            select: vi.fn((cols: string) => {
              selectSpy(table, cols);
              return {
                single: vi.fn(async () => ({
                  data: {
                    id: "tok-1",
                    workspace_id: "ws-1",
                    label: "Laptop",
                    last_used_at: null,
                    revoked_at: null,
                    created_at: "2026-11-22T00:00:00Z",
                  },
                  error: null,
                })),
              };
            }),
          })),
          update: vi.fn((payload: Record<string, unknown>) => {
            updateSpy(table, payload);
            return {
              eq: vi.fn(async () => ({ data: null, error: null })),
            };
          }),
        };
      }

      if (table === "workspaces") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({
                data: options.workspaceRow ?? null,
                error: null,
              })),
            })),
          })),
        };
      }

      if (table === "shop_profiles") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(() => ({
                limit: vi.fn(async () => ({
                  data: options.shopProfiles ?? [],
                  error: null,
                })),
              })),
            })),
          })),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  return { db: db as unknown as Db, selectSpy, updateSpy };
}

describe("worker-token-service", () => {
  it("generates prefixed tokens and deterministic SHA-256 hashes", () => {
    const { rawToken, tokenHash } = generateWorkerToken();
    expect(rawToken.startsWith(WORKER_TOKEN_PREFIX)).toBe(true);
    expect(rawToken.length).toBe(WORKER_TOKEN_PREFIX.length + 48);
    expect(tokenHash).toBe(hashWorkerToken(rawToken));
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("verifies active token for matching workspace and updates last_used_at", async () => {
    const { rawToken } = generateWorkerToken();
    const { db, updateSpy } = createMockDb({
      tokenRow: { id: "tok-1", workspace_id: "ws-1", revoked_at: null },
      workspaceRow: { id: "ws-1", owner_id: "user-1" },
      shopProfiles: [{ id: "shop-1" }],
    });

    const verified = await verifyWorkerToken(db, rawToken, "ws-1");
    expect(verified).toEqual({
      workspaceId: "ws-1",
      ownerId: "user-1",
      activeShopId: "shop-1",
    });
    expect(updateSpy).toHaveBeenCalledWith(
      "workspace_worker_tokens",
      expect.objectContaining({ last_used_at: expect.any(String) })
    );
  });

  it("rejects cross-workspace or missing expectedWorkspaceId", async () => {
    const { rawToken } = generateWorkerToken();
    const { db } = createMockDb({
      tokenRow: { id: "tok-1", workspace_id: "ws-1", revoked_at: null },
      workspaceRow: { id: "ws-1", owner_id: "user-1" },
    });

    await expect(verifyWorkerToken(db, rawToken, "ws-2")).rejects.toThrow(
      "Unauthorized workspace access"
    );
    await expect(verifyWorkerToken(db, rawToken)).rejects.toThrow(
      "Unauthorized workspace access"
    );
  });

  it("rejects missing, revoked, or non-prefixed tokens", async () => {
    const { db } = createMockDb({ tokenRow: null });
    await expect(verifyWorkerToken(db, "not_a_worker_token", "ws-1")).rejects.toThrow(
      "Invalid or expired authentication token"
    );
    await expect(verifyWorkerToken(db, `${WORKER_TOKEN_PREFIX}deadbeef`, "ws-1")).rejects.toThrow(
      "Invalid or expired authentication token"
    );
  });

  it("never selects token_hash when creating or listing tokens", async () => {
    const { db, selectSpy } = createMockDb({ listedTokens: [] });
    await createWorkerToken(db, "ws-1", "Laptop");
    await listWorkerTokens(db, "ws-1");

    for (const [, cols] of selectSpy.mock.calls) {
      expect(String(cols)).not.toContain("token_hash");
    }
  });

  it("rejects els_wk_ worker tokens in getApiAuthContext unless allowWorkerToken is true", async () => {
    const req = new Request("http://localhost/api/workspaces/ws-1/worker-tokens", {
      headers: { Authorization: `Bearer ${WORKER_TOKEN_PREFIX}deadbeef` },
    });

    await expect(getApiAuthContext(req, "ws-1")).rejects.toThrow(
      "Unauthorized: worker token not permitted for this endpoint"
    );
  });
});

describe("CLI worker HTTP mode", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    delete process.env.ELS_API_URL;
    delete process.env.ELS_WORKER_TOKEN;
    delete process.env.ELS_WORKSPACE_ID;
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses --api-url, --token, and env var fallbacks", () => {
    const fromFlags = parseArgs([
      "--once",
      "--provider=claude",
      "--workspace=ws-123",
      "--api-url=https://cloud.example.com/",
      "--token=els_wk_secret",
    ]);
    expect(fromFlags).toMatchObject({
      once: true,
      provider: "claude",
      workspaceId: "ws-123",
      apiUrl: "https://cloud.example.com",
      token: "els_wk_secret",
    });

    process.env.ELS_API_URL = "https://env.example.com///";
    process.env.ELS_WORKER_TOKEN = "els_wk_env";
    process.env.ELS_WORKSPACE_ID = "ws-env";
    const fromEnv = parseArgs(["--once"]);
    expect(fromEnv).toMatchObject({
      once: true,
      workspaceId: "ws-env",
      apiUrl: "https://env.example.com",
      token: "els_wk_env",
    });
  });

  it("requires workspaceId in HTTP worker mode", async () => {
    await expect(
      runHttpWorker({
        once: true,
        provider: "auto",
        pollMs: 100,
        apiUrl: "https://cloud.example.com",
        token: "els_wk_test",
      })
    ).rejects.toThrow("--workspace=<id> or ELS_WORKSPACE_ID is required");
  });

  it("claims, downloads contact sheet, executes CLI, and posts completion over HTTPS", async () => {
    const evidenceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "els-http-worker-"));
    tempDirs.push(evidenceRoot);

    const calls: Array<{ url: string; method: string; auth: string | null; body?: unknown }> = [];
    const fakeSheetBytes = Buffer.from("fake-jpeg-bytes");

    const validDraft = {
      listing: {
        title: "Handmade Walnut Ring Dish Jewelry Tray Gift",
        description: "Handcrafted solid walnut ring dish finished with natural oil.",
        tags: [
          "walnut ring dish",
          "jewelry tray",
          "wood ring holder",
          "gift for her",
          "artisan wood",
        ],
        category: "Home & Living > Storage",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
      notes: "ok",
    };

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || "GET";
      const headers = new Headers(init?.headers);
      const auth = headers.get("authorization");
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, auth, body });

      if (url.endsWith("/jobs/claim-next")) {
        return new Response(
          JSON.stringify({
            ok: true,
            job: {
              id: "job-1",
              workspace_id: "ws-1",
              product_id: "prod-1",
              kind: "copywriting.create",
              status: "processing",
              instruction: null,
              target_fields: [],
              parent_draft_id: null,
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith("/jobs/job-1/context")) {
        return new Response(
          JSON.stringify({
            ok: true,
            context: {
              product: {
                id: "prod-1",
                title: "Walnut Ring Dish",
                specs: { material: "Walnut" },
                description_text: "Solid walnut dish",
              },
              shopProfile: {},
              parentDraft: null,
              evidenceSheet: {
                contactSheetBase64: fakeSheetBytes.toString("base64"),
                manifest: { schema_version: 1, total_images: 1, images: [] },
              },
            },
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    // What the CLI could see while it ran: its jail folder's contents.
    let jailDir = "";
    let jailFiles: string[] = [];
    let sheetSeen: Buffer | null = null;
    const mockExec: CommandExecutor = vi.fn(async (_cmd, _args, opts) => {
      jailDir = opts.cwd;
      jailFiles = fs.readdirSync(opts.cwd).sort();
      sheetSeen = fs.readFileSync(path.join(opts.cwd, "contact-sheet.jpg"));
      return { code: 0, stderr: "", stdout: JSON.stringify(validDraft) };
    });

    const processed = await runHttpWorker(
      {
        once: true,
        provider: "agy",
        workspaceId: "ws-1",
        pollMs: 100,
        apiUrl: "https://cloud.example.com",
        token: "els_wk_test_token",
      },
      mockExec,
      () => {},
      mockFetch,
      evidenceRoot
    );

    expect(processed).toBe(1);
    expect(mockExec).toHaveBeenCalledTimes(1);
    expect(sheetSeen).toEqual(fakeSheetBytes);
    // The jail held only the job inputs (prompt, image and its index), and is deleted after the job.
    expect(jailFiles).toEqual(["contact-sheet.jpg", "contact-sheet.json", "prompt.md"]);
    expect(fs.existsSync(jailDir)).toBe(false);

    expect(calls.every((c) => c.auth === "Bearer els_wk_test_token")).toBe(true);
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(
      expect.arrayContaining([
        "POST /api/workspaces/ws-1/jobs/claim-next",
        "GET /api/workspaces/ws-1/jobs/job-1/context",
        "POST /api/workspaces/ws-1/jobs/job-1/progress",
        "POST /api/workspaces/ws-1/jobs/job-1/complete",
      ])
    );

    const completeCall = calls.find((c) => c.url.endsWith("/jobs/job-1/complete"));
    expect(completeCall?.body).toEqual(validDraft);
  });

  it("posts /fail when CLI execution fails in HTTP mode", async () => {
    const evidenceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "els-http-worker-fail-"));
    tempDirs.push(evidenceRoot);

    const calls: Array<{ url: string; body?: unknown }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });

      if (url.endsWith("/jobs/claim-next")) {
        return new Response(
          JSON.stringify({
            ok: true,
            job: {
              id: "job-2",
              workspace_id: "ws-1",
              product_id: "prod-1",
              kind: "copywriting.create",
              status: "processing",
              instruction: null,
              target_fields: [],
              parent_draft_id: null,
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith("/jobs/job-2/context")) {
        return new Response(
          JSON.stringify({
            ok: true,
            context: {
              product: { id: "prod-1", title: "Test" },
              shopProfile: {},
              evidenceSheet: {
                contactSheetBase64: Buffer.from("img").toString("base64"),
                manifest: { schema_version: 1, total_images: 0, images: [] },
              },
            },
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const failingExec: CommandExecutor = vi.fn(async () => ({
      code: 1,
      stderr: "CLI crashed",
      stdout: "",
    }));

    const processed = await runHttpWorker(
      {
        once: true,
        provider: "agy",
        workspaceId: "ws-1",
        pollMs: 100,
        apiUrl: "https://cloud.example.com",
        token: "els_wk_test_token",
      },
      failingExec,
      () => {},
      mockFetch,
      evidenceRoot
    );

    expect(processed).toBe(1);
    const failCall = calls.find((c) => c.url.endsWith("/jobs/job-2/fail"));
    expect(failCall).toBeDefined();
    expect(String((failCall?.body as { error?: string })?.error)).toContain("All providers failed");
  });
});

describe("standalone worker script", () => {
  it("buildStandaloneWorkerScript produces a self-contained HTTP worker without proprietary prompts", () => {
    const script = buildStandaloneWorkerScript({
      apiUrl: "https://etsy-listing-studio-eight.vercel.app/",
      workspaceId: "ws-999",
      token: "els_wk_baked",
    });

    expect(script).toContain('const DEFAULT_API_URL = "https://etsy-listing-studio-eight.vercel.app";');
    expect(script).toContain('const DEFAULT_WORKSPACE_ID = "ws-999";');
    expect(script).toContain('const DEFAULT_TOKEN = "els_wk_baked";');
    expect(script).toContain("/jobs/claim-next");
    expect(script).toContain("/context");
    expect(script).toContain("/progress");
    expect(script).toContain("/complete");
    expect(script).not.toContain("EVIDENCE INTEGRITY OVER OPTIMIZATION");
    expect(script).not.toContain("@supabase/");
  });
});
