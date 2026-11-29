import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildProviderInvocation,
  generateDraftViaCli,
  parseArgs,
  parseCliDraft,
  runHttpWorker,
  selectProviders,
  type CommandExecutor,
} from "@/cli/worker";
import {
  formatProgressMessage,
  formatStreamJsonEvent,
  parseProgressMessage,
} from "@/lib/copywriting/cli-logs";

const goodDraft = {
  listing: {
    title: "Handmade Ceramic Mug, Coffee Lover Gift",
    description: "A handmade ceramic mug.",
    tags: ["ceramic mug", "coffee gift"],
    category: "Home & Living > Kitchen",
    price: null,
  },
  evidence: [],
  inspected_images: [],
  conflicts: [],
  omitted_fields: [],
  warnings: [],
};
const badDraft = {
  ...goodDraft,
  listing: { ...goodDraft.listing, title: "x".repeat(300) },
};

const ok = (stdout: string) => ({ stdout, stderr: "", code: 0 });

describe("parseCliDraft", () => {
  it("parses a raw draft", () => {
    expect(parseCliDraft(JSON.stringify(goodDraft)).listing.title).toBe(goodDraft.listing.title);
  });
  it("unwraps a claude envelope with fenced JSON in result", () => {
    const env = { type: "result", result: "Here:\n```json\n" + JSON.stringify(goodDraft) + "\n```" };
    expect(parseCliDraft(JSON.stringify(env)).listing.tags).toHaveLength(2);
  });
  it("unwraps structured_output objects", () => {
    expect(parseCliDraft(JSON.stringify({ structured_output: goodDraft })).listing).toBeTruthy();
  });
  it("throws on garbage and on CLI errors", () => {
    expect(() => parseCliDraft("no json here")).toThrow();
    expect(() => parseCliDraft(JSON.stringify({ is_error: true, result: "boom" }))).toThrow(/boom/);
  });
  it("parses NDJSON stream-json output with tool events before final result", () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init", model: "claude-3-7" }),
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/tmp/prompt.md" } }] },
      }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "base64..." }] } }),
      JSON.stringify({ type: "result", result: "```json\n" + JSON.stringify(goodDraft) + "\n```" }),
    ].join("\n");
    expect(parseCliDraft(ndjson).listing.title).toBe(goodDraft.listing.title);
  });
  it("parses NDJSON stream-json error result", () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({ type: "result", is_error: true, result: "stream boom" }),
    ].join("\n");
    expect(() => parseCliDraft(ndjson)).toThrow(/stream boom/);
  });
});

describe("buildProviderInvocation", () => {
  it("uses stream-json for agy and claude (with --verbose)", () => {
    const agy = buildProviderInvocation("agy", "go", ["/tmp/dir"]);
    expect(agy.command).toBe("agy");
    expect(agy.args).toContain("--output-format");
    expect(agy.args).toContain("stream-json");

    const claude = buildProviderInvocation("claude", "go", ["/tmp/dir"]);
    expect(claude.command).toBe("claude");
    expect(claude.args).toContain("--output-format");
    expect(claude.args).toContain("stream-json");
    expect(claude.args).toContain("--verbose");
  });
});

describe("cli-logs helpers", () => {
  it("formats and parses progress messages with tail logs", () => {
    expect(formatProgressMessage("Building sheet", [])).toBe("Building sheet");
    expect(parseProgressMessage("Building sheet")).toEqual({
      summary: "Building sheet",
      logs: [],
    });
    expect(parseProgressMessage(null)).toEqual({ summary: "", logs: [] });

    const lines = Array.from({ length: 20 }, (_, i) => `[00:00:${String(i).padStart(2, "0")}] Line ${i + 1}`);
    const encoded = formatProgressMessage("Local CLI is writing the listing.", lines);
    const parsed = parseProgressMessage(encoded);
    expect(parsed.summary).toBe("Local CLI is writing the listing.");
    expect(parsed.logs).toHaveLength(15);
    expect(parsed.logs[0]).toContain("Line 6");
    expect(parsed.logs[14]).toContain("Line 20");
  });

  it("formats stream-json events concisely and ignores noisy deltas", () => {
    expect(
      formatStreamJsonEvent(JSON.stringify({ type: "system", subtype: "init", model: "sonnet" }))
    ).toBe("Session started (sonnet)");

    expect(
      formatStreamJsonEvent(
        JSON.stringify({
          type: "assistant",
          message: {
            content: [
              { type: "tool_use", name: "Read", input: { file_path: "C:\\evidence\\contact-sheet.jpg" } },
            ],
          },
        })
      )
    ).toBe("Tool -> Read(contact-sheet.jpg)");

    expect(
      formatStreamJsonEvent(JSON.stringify({ type: "content_block_delta", delta: { text: "partial" } }))
    ).toBeNull();
    expect(
      formatStreamJsonEvent(JSON.stringify({ type: "user", message: { content: "huge base64" } }))
    ).toBeNull();
    expect(
      formatStreamJsonEvent(JSON.stringify({ type: "result", is_error: false, duration_ms: 4200 }))
    ).toBe("CLI finished (4.2s)");
    expect(
      formatStreamJsonEvent(JSON.stringify({ type: "result", is_error: true, result: "rate limit" }))
    ).toBe("Error: rate limit");
    expect(formatStreamJsonEvent("not json")).toBeNull();
  });
});

describe("provider selection", () => {
  it("auto tries agy then claude", () => {
    expect(selectProviders("auto")).toEqual(["agy", "claude"]);
    expect(selectProviders("claude")).toEqual(["claude"]);
    expect(selectProviders("agy")).toEqual(["agy"]);
  });
  it("parses args", () => {
    expect(parseArgs(["--", "--once", "--provider=claude", "--workspace=w1"])).toMatchObject({
      once: true,
      provider: "claude",
      workspaceId: "w1",
    });
    expect(() => parseArgs(["--provider=x"])).toThrow();
  });
});

describe("generateDraftViaCli", () => {
  const base = {
    instruction: "go",
    retryInstruction: (m: string[]) => `retry ${m.join(" ")}`,
    cwd: ".",
    dirs: ["."],
  };

  it("falls back to claude when agy fails", async () => {
    const exec: CommandExecutor = vi.fn(async (cmd) =>
      cmd === "agy" ? { stdout: "", stderr: "nope", code: 1 } : ok(JSON.stringify(goodDraft))
    );
    const res = await generateDraftViaCli({ ...base, exec, providers: selectProviders("auto") });
    expect(res.provider).toBe("claude");
    expect((exec as any).mock.calls.map((c: any[]) => c[0])).toEqual(["agy", "claude"]);
  });

  it("forced provider does not fall back", async () => {
    const exec: CommandExecutor = vi.fn(async () => ({ stdout: "", stderr: "x", code: 1 }));
    await expect(
      generateDraftViaCli({ ...base, exec, providers: selectProviders("agy") })
    ).rejects.toThrow(/All providers failed/);
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it("retries once with validation feedback", async () => {
    const exec: CommandExecutor = vi
      .fn()
      .mockResolvedValueOnce(ok(JSON.stringify(badDraft)))
      .mockResolvedValueOnce(ok(JSON.stringify(goodDraft)));
    const res = await generateDraftViaCli({ ...base, exec, providers: ["agy"] });
    expect(res.provider).toBe("agy");
    expect(exec).toHaveBeenCalledTimes(2);
    expect((exec as any).mock.calls[1][1][1]).toMatch(/^retry /);
  });

  it("fails when the retry is still invalid", async () => {
    const exec: CommandExecutor = vi.fn(async () => ok(JSON.stringify(badDraft)));
    await expect(generateDraftViaCli({ ...base, exec, providers: ["agy"] })).rejects.toThrow(
      /validation failed after retry/
    );
    expect(exec).toHaveBeenCalledTimes(2);
  });
});

describe("runHttpWorker heartbeat", () => {
  it("posts a progress heartbeat at least every 2 minutes while the CLI runs", async () => {
    vi.useFakeTimers();
    try {
      const evidenceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "els-hb-"));
      const job = {
        id: "job-hb",
        workspace_id: "ws-1",
        product_id: "p-1",
        kind: "copywriting.create",
        status: "processing",
        instruction: null,
        target_fields: [],
      };
      const progressAt: number[] = [];
      let claims = 0;
      const fetchImpl = (async (url: string) => {
        const u = String(url);
        let body: unknown = { ok: true };
        if (u.endsWith("/claim-next")) {
          body = { ok: true, job: claims++ === 0 ? job : null };
        } else if (u.endsWith("/context")) {
          body = {
            ok: true,
            context: {
              job,
              product: { title: "Mug", specs: {} },
              shopProfile: {},
              evidenceSheet: { contactSheetBase64: "AA==", manifest: [] },
            },
          };
        } else if (u.endsWith("/progress")) {
          progressAt.push(Date.now());
        }
        return new Response(JSON.stringify(body), { status: 200 });
      }) as unknown as typeof fetch;

      const CLI_RUN_MS = 7 * 60_000;
      let cliStartedAt = 0;
      const exec: CommandExecutor = () =>
        new Promise((resolve) => {
          cliStartedAt = Date.now();
          setTimeout(() => resolve({ stdout: "", stderr: "boom", code: 1 }), CLI_RUN_MS);
        });

      const run = runHttpWorker(
        { apiUrl: "http://x.test", token: "t", workspaceId: "ws-1", once: true, pollMs: 10, provider: "claude" },
        exec,
        () => {},
        fetchImpl,
        evidenceRoot
      );
      await vi.advanceTimersByTimeAsync(CLI_RUN_MS + 5_000);
      await run;

      const during = progressAt.filter((t) => t >= cliStartedAt && t <= cliStartedAt + CLI_RUN_MS);
      const points = [cliStartedAt, ...during, cliStartedAt + CLI_RUN_MS];
      const maxGap = Math.max(...points.slice(1).map((t, i) => t - points[i]));
      expect(maxGap).toBeLessThanOrEqual(2 * 60_000);
    } finally {
      vi.useRealTimers();
    }
  });
});
