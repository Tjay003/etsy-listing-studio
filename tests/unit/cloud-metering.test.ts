import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CloudCopyJobFailedError,
  enqueueCopywritingJob,
  executeDirectApiJob,
} from "@/services/copywriting-service";
import { InsufficientCreditsError } from "@/services/errors";
import type { Db } from "@/services/errors";

interface MockWalletState {
  monthly_credits_remaining: number;
  topup_credits_balance: number;
}

function createMockMeteringDb(options: {
  copywritingMode: "direct_api" | "cli_queue";
  initialCredits: number;
}) {
  const wallet: MockWalletState = {
    monthly_credits_remaining: 0,
    topup_credits_balance: options.initialCredits,
  };
  const jobs: any[] = [];
  const drafts: any[] = [];
  const ledger: any[] = [];
  const refunds: any[] = [];
  let draftInsertFails = false;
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
            workspace_id: "ws-1",
            shop_profile_id: "shop-1",
            title: "Handmade Ceramic Mug",
            specs: {},
            description_text: "Stoneware mug",
          };
          return { data: singleRow ? row : [row], error: null };
        }
        if (table === "workspaces") {
          const row = { id: "ws-1", copywriting_mode: options.copywritingMode };
          return { data: singleRow ? row : [row], error: null };
        }
        if (table === "credit_wallets") {
          const row = {
            workspace_id: "ws-1",
            monthly_credits_limit: 0,
            ...wallet,
            billing_cycle_anchor: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          return { data: singleRow ? row : [row], error: null };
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
            if (draftInsertFails) {
              return { data: null, error: { message: "duplicate key value" } };
            }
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
    rpc: async (fn: string, args: any) => {
      if (fn === "admin_adjust_credits") {
        refunds.push(args);
        wallet.topup_credits_balance += args.p_credits_delta;
        return {
          data: [
            {
              monthly_credits_remaining: wallet.monthly_credits_remaining,
              topup_credits_balance: wallet.topup_credits_balance,
              applied_delta: args.p_credits_delta,
              ledger_id: "ledger-refund",
            },
          ],
          error: null,
        };
      }
      if (fn === "complete_copywriting_job") {
        if (draftInsertFails) {
          return { data: null, error: { message: "duplicate key value" } };
        }
        const job = jobs.find((j) => j.id === args.p_job_id);
        const draft = {
          id: `draft-${drafts.length + 1}`,
          job_id: args.p_job_id,
          version: drafts.length + 1,
          ...args.p_draft,
        };
        drafts.push(draft);
        Object.assign(job, { status: "completed", progress_stage: "completed" });
        return { data: { outcome: "completed", status: "completed", draft, job }, error: null };
      }
      if (fn !== "settle_usage_credits") {
        return { data: null, error: { message: `unexpected rpc ${fn}` } };
      }
      const available = wallet.monthly_credits_remaining + wallet.topup_credits_balance;
      const actualDeducted = Math.min(available, args.p_credits);
      const clamped = args.p_credits > available;
      wallet.topup_credits_balance = Math.max(0, wallet.topup_credits_balance - actualDeducted);
      ledger.push({
        action_type: args.p_action_type,
        provider: args.p_provider,
        credits_delta: -actualDeducted,
        estimated_usd_cost: args.p_estimated_usd_cost,
        metadata: { ...args.p_metadata, clamped, actual_deducted: actualDeducted },
      });
      return {
        data: [
          {
            monthly_credits_remaining: wallet.monthly_credits_remaining,
            topup_credits_balance: wallet.topup_credits_balance,
            actual_deducted: actualDeducted,
            clamped,
          },
        ],
        error: null,
      };
    },
  };

  return {
    db: db as Db,
    wallet,
    jobs,
    ledger,
    refunds,
    failDraftInsert: () => {
      draftInsertFails = true;
    },
  };
}

function validListing() {
  return {
    title: "Handmade Ceramic Mug, Cozy Stoneware Coffee Cup",
    description: "Crafted stoneware mug.",
    tags: ["ceramic mug", "coffee cup", "stoneware", "gift"],
    category: "Home & Living",
    price: null,
  };
}

function geminiResponse(listing: Record<string, unknown>) {
  const text = JSON.stringify({
    listing,
    evidence: [],
    inspected_images: [],
    conflicts: [],
    omitted_fields: [],
    warnings: [],
    notes: "",
  });
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
      // $0.003 + $0.005 = $0.008 -> 8 credits
      usageMetadata: { promptTokenCount: 10_000, candidatesTokenCount: 2_000, thoughtsTokenCount: 0 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

async function seedQueuedJob(db: Db): Promise<string> {
  const { data } = await db
    .from("jobs")
    .insert({ workspace_id: "ws-1", product_id: "prod-1", kind: "copywriting.create", status: "queued", target_fields: [] })
    .select()
    .single();
  return data.id;
}

describe("usage-based cloud metering", () => {
  const savedGemini = process.env.GEMINI_API_KEY;
  const savedFetchFlag = process.env.VITEST_MOCK_FETCH;
  const savedBilling = process.env.BILLING_ENABLED;

  beforeEach(() => {
    delete process.env.BILLING_ENABLED;
    delete process.env.GEMINI_API_KEY;
    delete process.env.VITEST_MOCK_FETCH;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (savedGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedGemini;
    if (savedFetchFlag === undefined) delete process.env.VITEST_MOCK_FETCH;
    else process.env.VITEST_MOCK_FETCH = savedFetchFlag;
    if (savedBilling === undefined) delete process.env.BILLING_ENABLED;
    else process.env.BILLING_ENABLED = savedBilling;
  });

  it("blocks direct_api with InsufficientCreditsError (402) when balance is 0, even when BILLING_ENABLED is false", async () => {
    const { db, jobs } = createMockMeteringDb({
      copywritingMode: "direct_api",
      initialCredits: 0,
    });

    process.env.GEMINI_API_KEY = "test-key";
    process.env.VITEST_MOCK_FETCH = "true";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(
      enqueueCopywritingJob(db, "ws-1", { productId: "prod-1" })
    ).rejects.toBeInstanceOf(InsufficientCreditsError);
    expect(jobs).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("deducts proportional credits from Gemini usageMetadata and clamps final credits at 0", async () => {
    const { db, wallet, ledger } = createMockMeteringDb({
      copywritingMode: "direct_api",
      initialCredits: 5,
    });

    process.env.GEMINI_API_KEY = "test-key";
    process.env.VITEST_MOCK_FETCH = "true";

    const mockListingJson = JSON.stringify({
      listing: {
        title: "Handmade Ceramic Mug, Cozy Stoneware Coffee Cup",
        description: "Crafted stoneware mug.",
        tags: ["ceramic mug", "coffee cup", "stoneware", "gift"],
        category: "Home & Living",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
      notes: "",
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: mockListingJson }] } }],
          usageMetadata: {
            promptTokenCount: 10_000, // $0.003
            candidatesTokenCount: 2_000, // $0.005
            thoughtsTokenCount: 0,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const job = await enqueueCopywritingJob(db, "ws-1", { productId: "prod-1" });
    expect(job.status).toBe("completed");
    // Requested 8 credits ($0.008 * 1000), clamped to available 5
    expect(wallet.topup_credits_balance).toBe(0);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].credits_delta).toBe(-5);
    expect(ledger[0].estimated_usd_cost).toBeCloseTo(0.008, 6);
    expect(ledger[0].metadata.clamped).toBe(true);
  });

  it("deducts 0 credits when the cloud provider fails", async () => {
    const { db, wallet, ledger } = createMockMeteringDb({
      copywritingMode: "direct_api",
      initialCredits: 100,
    });

    process.env.GEMINI_API_KEY = "test-key";
    process.env.VITEST_MOCK_FETCH = "true";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("upstream error", { status: 500 })
    );

    await expect(
      enqueueCopywritingJob(db, "ws-1", { productId: "prod-1" })
    ).rejects.toThrow(/Cloud copywriting failed/);

    expect(wallet.topup_credits_balance).toBe(100);
    expect(ledger).toHaveLength(0);
  });

  it("marks the Cloud copy job failed (not stuck in processing) when the provider throws", async () => {
    const { db, jobs, ledger } = createMockMeteringDb({
      copywritingMode: "direct_api",
      initialCredits: 100,
    });

    process.env.GEMINI_API_KEY = "test-key";
    process.env.VITEST_MOCK_FETCH = "true";
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network down"));

    const err = await enqueueCopywritingJob(db, "ws-1", { productId: "prod-1" }).catch(
      (e) => e
    );

    expect(err).toBeInstanceOf(CloudCopyJobFailedError);
    expect(err.status).toBe(502);
    expect(err.job.status).toBe("failed");
    expect(err.job.error).toMatch(/Cloud copywriting failed/);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe("failed");
    expect(jobs[0].error).toMatch(/network down/);
    expect(ledger).toHaveLength(0);
  });

  it("fails the job with 422 and settles no credits when the draft fails validation", async () => {
    const { db, jobs, ledger, wallet } = createMockMeteringDb({
      copywritingMode: "direct_api",
      initialCredits: 100,
    });

    process.env.GEMINI_API_KEY = "test-key";
    process.env.VITEST_MOCK_FETCH = "true";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      geminiResponse({ ...validListing(), title: "A".repeat(200) })
    );

    const err = await enqueueCopywritingJob(db, "ws-1", { productId: "prod-1" }).catch(
      (e) => e
    );

    expect(err).toBeInstanceOf(CloudCopyJobFailedError);
    expect(err.status).toBe(422);
    expect(jobs[0].status).toBe("failed");
    expect(jobs[0].error).toMatch(/validation failed/i);
    expect(ledger).toHaveLength(0);
    expect(wallet.topup_credits_balance).toBe(100);
  });

  it("refunds settled credits when saving the draft fails after settlement", async () => {
    const { db, jobs, ledger, wallet, failDraftInsert, refunds } = createMockMeteringDb({
      copywritingMode: "direct_api",
      initialCredits: 100,
    });
    failDraftInsert();

    process.env.GEMINI_API_KEY = "test-key";
    process.env.VITEST_MOCK_FETCH = "true";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(geminiResponse(validListing()));

    const err = await executeDirectApiJob(db, "ws-1", await seedQueuedJob(db), {
      skipTrialCheck: true,
      serviceDb: db,
    }).catch((e) => e);

    expect(err).toBeInstanceOf(CloudCopyJobFailedError);
    expect(jobs[0].status).toBe("failed");
    expect(ledger).toHaveLength(1);
    expect(ledger[0].credits_delta).toBe(-8);
    expect(refunds).toHaveLength(1);
    expect(refunds[0].p_credits_delta).toBe(8);
    expect(refunds[0].p_reason).toBe("auto_refund_failed_job");
    expect(refunds[0].p_metadata.job_id).toBe(jobs[0].id);
    expect(wallet.topup_credits_balance).toBe(100);
  });

  it("never checks or deducts credits in cli_queue mode even at 0 credits", async () => {
    const { db, jobs, ledger } = createMockMeteringDb({
      copywritingMode: "cli_queue",
      initialCredits: 0,
    });

    const job = await enqueueCopywritingJob(db, "ws-1", { productId: "prod-1" });
    expect(job.status).toBe("queued");
    expect(jobs).toHaveLength(1);
    expect(ledger).toHaveLength(0);
  });
});
