import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/evidence-sheet", () => ({
  prepareEvidenceSheet: vi.fn(async () => ({
    contactSheetBuffer: Buffer.from("fake-sheet"),
    manifest: { images: [{ id: "img-1", position: 1 }] },
  })),
}));

import { planScenePromptsViaCloudApi } from "@/services/scene-prompt-service";
import { InsufficientCreditsError } from "@/services/errors";
import type { Db } from "@/services/errors";
import { setCreditSettlementDbForTesting } from "@/services/credit-wallet-service";

function createMockDb(initialCredits: number) {
  const wallet = { monthly_credits_remaining: 0, topup_credits_balance: initialCredits };
  const ledger: any[] = [];
  const jobs: any[] = [];
  const packs: any[] = [];
  const reservations: Array<{ id: string; credits: number; action_type: string; settled: boolean }> = [];

  const makeBuilder = (table: string) => {
    let op: "select" | "insert" = "select";
    let payload: any = null;
    const builder: any = {
      select: () => builder,
      insert(data: any) {
        op = "insert";
        payload = data;
        return builder;
      },
      eq: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => builder._exec(),
      single: async () => builder._exec(),
      async _exec() {
        if (table === "source_products") {
          return {
            data: {
              id: "prod-1",
              shop_profile_id: null,
              title: "Oak Side Table",
              specs: {},
              description_text: null,
              reference_image_id: "img-1",
            },
            error: null,
          };
        }
        if (table === "credit_wallets") {
          return {
            data: { workspace_id: "ws-1", monthly_credits_limit: 0, ...wallet },
            error: null,
          };
        }
        if (table === "jobs" && op === "insert") {
          const row = { id: `job-${jobs.length + 1}`, ...payload };
          jobs.push(row);
          return { data: row, error: null };
        }
        if (table === "scene_prompt_packs" && op === "insert") {
          const row = { id: `pack-${packs.length + 1}`, ...payload };
          packs.push(row);
          return { data: row, error: null };
        }
        return { data: null, error: null };
      },
    };
    return builder;
  };

  const db: any = {
    from: (table: string) => makeBuilder(table),
    rpc: async (fn: string, args: any) => {
      if (fn === "reserve_credits") {
        const available = wallet.monthly_credits_remaining + wallet.topup_credits_balance;
        const held = reservations.filter((r) => !r.settled).reduce((s, r) => s + r.credits, 0);
        if (available - held < args.p_credits) {
          return { data: null, error: { message: "insufficient credits" } };
        }
        const id = `res-${reservations.length + 1}`;
        reservations.push({ id, credits: args.p_credits, action_type: args.p_action_type, settled: false });
        return { data: id, error: null };
      }
      if (fn !== "settle_reservation") {
        return { data: null, error: { message: `unexpected rpc ${fn}` } };
      }
      const reservation = reservations.find((r) => r.id === args.p_reservation_id)!;
      reservation.settled = true;
      const available = wallet.monthly_credits_remaining + wallet.topup_credits_balance;
      const actual = Math.min(available, args.p_actual_credits);
      if (actual === 0) {
        return { data: [{ ...wallet, actual_deducted: 0, clamped: false }], error: null };
      }
      wallet.topup_credits_balance -= actual;
      ledger.push({
        action_type: reservation.action_type,
        provider: args.p_provider,
        product_id: args.p_product_id,
        credits_delta: -actual,
        estimated_usd_cost: args.p_estimated_usd_cost,
        metadata: args.p_metadata,
      });
      return {
        data: [
          {
            monthly_credits_remaining: wallet.monthly_credits_remaining,
            topup_credits_balance: wallet.topup_credits_balance,
            actual_deducted: actual,
            clamped: args.p_actual_credits > available,
          },
        ],
        error: null,
      };
    },
  };

  // The server settles reservations with a service client; route it to the same fake.
  setCreditSettlementDbForTesting(db as Db);
  return { db: db as Db, wallet, ledger, jobs, packs, reservations };
}

function geminiPlanResponse() {
  const text = JSON.stringify({
    analysis: { productType: "oak table", scaleAndSetting: "living room", rationale: "fits" },
    flowPrompt: "One full-frame lifestyle photo preserving the exact product.",
    flowTileNumber: 1,
    prompts: [
      { id: "hero", label: "Hero", prompt: "Beside a sofa.", tileNumber: 1 },
    ],
  });
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
      // gemini-2.5-flash: 10k in = $0.003, 2k out = $0.005 -> $0.008 -> 8 credits
      usageMetadata: { promptTokenCount: 10_000, candidatesTokenCount: 2_000, thoughtsTokenCount: 0 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

describe("Cloud scene-prompt planning metering", () => {
  const saved = {
    openai: process.env.OPENAI_API_KEY,
    gemini: process.env.GEMINI_API_KEY,
    google: process.env.GOOGLE_API_KEY,
    model: process.env.GEMINI_COPY_MODEL,
    perUsd: process.env.CREDITS_PER_USD,
  };

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_COPY_MODEL;
    delete process.env.CREDITS_PER_USD;
    process.env.GEMINI_API_KEY = "test-key";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setCreditSettlementDbForTesting(null);
    const restore = (k: string, v: string | undefined) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    };
    restore("OPENAI_API_KEY", saved.openai);
    restore("GEMINI_API_KEY", saved.gemini);
    restore("GOOGLE_API_KEY", saved.google);
    restore("GEMINI_COPY_MODEL", saved.model);
    restore("CREDITS_PER_USD", saved.perUsd);
  });

  it("rejects with InsufficientCreditsError and never calls the provider when the Credit Wallet is empty", async () => {
    const { db, ledger, jobs } = createMockDb(0);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(planScenePromptsViaCloudApi(db, "ws-1", "prod-1")).rejects.toBeInstanceOf(
      InsufficientCreditsError
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ledger).toHaveLength(0);
    expect(jobs).toHaveLength(0);
  });

  it("settles one ledger row with credits computed from Gemini usageMetadata", async () => {
    const { db, ledger, wallet } = createMockDb(100);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(geminiPlanResponse());

    const result = await planScenePromptsViaCloudApi(db, "ws-1", "prod-1");

    expect(result.creditsDeducted).toBe(8);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].action_type).toBe("vision_copywriting");
    expect(ledger[0].credits_delta).toBe(-8);
    expect(ledger[0].estimated_usd_cost).toBeCloseTo(0.008, 6);
    expect(ledger[0].product_id).toBe("prod-1");
    expect(ledger[0].metadata.kind).toBe("scene_prompts");
    expect(ledger[0].metadata.job_id).toBe(result.job.id);
    expect(ledger[0].metadata.pack_id).toBe(result.pack.id);
    expect(wallet.topup_credits_balance).toBe(92);
  });

  it("rejects with InsufficientCreditsError when the balance is below the planning ceiling", async () => {
    // gemini-2.5-flash ceiling: 20k in + 8k out = $0.026 -> 26 credits
    const { db, ledger, jobs } = createMockDb(25);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(planScenePromptsViaCloudApi(db, "ws-1", "prod-1")).rejects.toBeInstanceOf(
      InsufficientCreditsError
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ledger).toHaveLength(0);
    expect(jobs).toHaveLength(0);
  });

  it("releases the reservation and charges nothing when the provider fails", async () => {
    const { db, ledger, reservations } = createMockDb(100);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("boom", { status: 500 }));

    await expect(planScenePromptsViaCloudApi(db, "ws-1", "prod-1")).rejects.toThrow(
      /Gemini scene planning failed/
    );
    expect(ledger).toHaveLength(0);
    expect(reservations).toHaveLength(1);
    expect(reservations[0].settled).toBe(true);
  });
});
