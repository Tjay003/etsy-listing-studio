import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
  enqueueCopywritingJob,
  consumeWorkspaceTrialQuota,
} from "@/services/copywriting-service";
import { TrialQuotaExceededError } from "@/services/errors";
import type { Db } from "@/services/errors";

interface MockWorkspaceState {
  id: string;
  copywriting_mode: "direct_api" | "cli_queue";
  trial_listings_used?: number;
  trial_listings_limit?: number;
}

function createMockDb(
  initialWorkspace: MockWorkspaceState,
  options: { withRpc?: boolean } = {}
) {
  const workspace: MockWorkspaceState = { ...initialWorkspace };
  const jobs: any[] = [];
  const drafts: any[] = [];
  let jobSeq = 0;

  const makeBuilder = (table: string) => {
    let op: "select" | "insert" | "update" = "select";
    let payload: any = null;
    const filters: Record<string, any> = {};

    const builder: any = {
      select() {
        return builder;
      },
      insert(data: any) {
        op = "insert";
        payload = data;
        return builder;
      },
      update(data: any) {
        op = "update";
        payload = data;
        return builder;
      },
      eq(col: string, val: any) {
        filters[col] = val;
        return builder;
      },
      in() {
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      async maybeSingle() {
        return builder._exec(true);
      },
      async single() {
        return builder._exec(true);
      },
      then(resolve: any, reject: any) {
        return builder._exec(false).then(resolve, reject);
      },
      async _exec(singleRow: boolean) {
        if (table === "source_products") {
          const row = {
            id: filters.id || "prod-1",
            workspace_id: workspace.id,
            shop_profile_id: "shop-1",
            raw_title: "Handmade Ceramic Mug",
          };
          return { data: singleRow ? row : [row], error: null };
        }
        if (table === "workspaces") {
          if (op === "update") {
            Object.assign(workspace, payload);
            return { data: singleRow ? { ...workspace } : [{ ...workspace }], error: null };
          }
          return { data: singleRow ? { ...workspace } : [{ ...workspace }], error: null };
        }
        if (table === "shop_profiles") {
          const row = { id: "shop-1", shop_name: "Test Shop" };
          return { data: singleRow ? row : [row], error: null };
        }
        if (table === "product_images") {
          return { data: singleRow ? null : [], error: null };
        }
        if (table === "jobs") {
          if (op === "insert") {
            const record = { id: `job-${++jobSeq}`, ...payload };
            jobs.push(record);
            return { data: record, error: null };
          }
          if (op === "update") {
            const target = jobs.find((j) => j.id === filters.id) || jobs[jobs.length - 1];
            if (target) Object.assign(target, payload);
            return { data: target || null, error: null };
          }
          const target = filters.id ? jobs.find((j) => j.id === filters.id) : jobs;
          return { data: target || null, error: null };
        }
        if (table === "listing_drafts") {
          if (op === "insert") {
            const record = { id: `draft-${drafts.length + 1}`, ...payload };
            drafts.push(record);
            return { data: record, error: null };
          }
          return { data: singleRow ? null : drafts, error: null };
        }
        return { data: singleRow ? null : [], error: null };
      },
    };
    return builder;
  };

  const db: any = {
    from: (table: string) => makeBuilder(table),
  };

  if (options.withRpc !== false) {
    db.rpc = async (fn: string, args: { p_workspace_id: string }) => {
      if (fn !== "consume_workspace_trial_listing") {
        return { data: null, error: { message: "unknown rpc" } };
      }
      if (args.p_workspace_id !== workspace.id) {
        return { data: null, error: { message: "workspace not found" } };
      }
      const used = workspace.trial_listings_used ?? 0;
      const limit = workspace.trial_listings_limit ?? 10;
      if (used >= limit) {
        return { data: [{ allowed: false, used, trial_limit: limit }], error: null };
      }
      workspace.trial_listings_used = used + 1;
      return {
        data: [{ allowed: true, used: workspace.trial_listings_used, trial_limit: limit }],
        error: null,
      };
    };
  }

  return { db: db as Db, workspace, jobs };
}

describe("10-listing cloud trial quota", () => {
  const savedBilling = process.env.BILLING_ENABLED;
  const savedGemini = process.env.GEMINI_API_KEY;
  const savedOpenAi = process.env.OPENAI_API_KEY;

  beforeEach(() => {
    delete process.env.BILLING_ENABLED;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (savedBilling === undefined) delete process.env.BILLING_ENABLED;
    else process.env.BILLING_ENABLED = savedBilling;
    if (savedGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedGemini;
    if (savedOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedOpenAi;
  });

  it("allows 10 direct_api runs and blocks the 11th with TrialQuotaExceededError without inserting a job or calling Gemini", async () => {
    const { db, workspace, jobs } = createMockDb({
      id: "ws-trial",
      copywriting_mode: "direct_api",
      trial_listings_used: 0,
      trial_listings_limit: 10,
    });

    for (let i = 1; i <= 10; i++) {
      const job = await enqueueCopywritingJob(db, "ws-trial", {
        productId: "prod-1",
      });
      expect(job.status).toBe("completed");
      expect(workspace.trial_listings_used).toBe(i);
    }

    expect(jobs).toHaveLength(10);

    // Enable GEMINI_API_KEY on the 11th call and spy on fetch to prove Gemini is never called
    process.env.GEMINI_API_KEY = "test-gemini-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    let caught: unknown;
    try {
      await enqueueCopywritingJob(db, "ws-trial", { productId: "prod-1" });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(TrialQuotaExceededError);
    expect((caught as TrialQuotaExceededError).code).toBe("TRIAL_QUOTA_EXCEEDED");
    expect((caught as TrialQuotaExceededError).used).toBe(10);
    expect((caught as TrialQuotaExceededError).limit).toBe(10);
    expect(jobs).toHaveLength(10);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never blocks cli_queue jobs even when trial quota is exhausted", async () => {
    const { db, jobs } = createMockDb({
      id: "ws-cli",
      copywriting_mode: "cli_queue",
      trial_listings_used: 10,
      trial_listings_limit: 10,
    });

    const job = await enqueueCopywritingJob(db, "ws-cli", {
      productId: "prod-1",
    });

    expect(job.status).toBe("queued");
    expect(jobs).toHaveLength(1);
  });

  it("falls back to workspace table check when rpc is unavailable and allows legacy mocks without trial columns", async () => {
    const { db: fallbackDb, workspace } = createMockDb(
      {
        id: "ws-fallback",
        copywriting_mode: "direct_api",
        trial_listings_used: 9,
        trial_listings_limit: 10,
      },
      { withRpc: false }
    );

    const tenth = await consumeWorkspaceTrialQuota(fallbackDb, "ws-fallback");
    expect(tenth).toEqual({ allowed: true, used: 10, limit: 10 });
    expect(workspace.trial_listings_used).toBe(10);

    await expect(
      consumeWorkspaceTrialQuota(fallbackDb, "ws-fallback")
    ).rejects.toBeInstanceOf(TrialQuotaExceededError);

    const { db: legacyDb } = createMockDb(
      {
        id: "ws-legacy",
        copywriting_mode: "direct_api",
      },
      { withRpc: false }
    );
    await expect(
      consumeWorkspaceTrialQuota(legacyDb, "ws-legacy")
    ).resolves.toEqual({ allowed: true, used: 0, limit: 10 });
  });
});
