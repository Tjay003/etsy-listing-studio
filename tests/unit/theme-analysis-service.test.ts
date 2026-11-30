import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeInspoTheme } from "@/services/theme-analysis-service";
import { InsufficientCreditsError } from "@/services/errors";
import type { Db } from "@/services/errors";
import { setCreditSettlementDbForTesting } from "@/services/credit-wallet-service";

function createMockDb(initialCredits: number) {
  const wallet = { monthly_credits_remaining: 0, topup_credits_balance: initialCredits };
  const ledger: any[] = [];
  const reservations: Array<{ id: string; credits: number; action_type: string; settled: boolean; actual?: number }> = [];

  const db: any = {
    from: () => {
      throw new Error("theme analysis should not query tables directly");
    },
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
      reservation.actual = args.p_actual_credits;
      const actual = Math.min(wallet.topup_credits_balance, args.p_actual_credits);
      wallet.topup_credits_balance -= actual;
      if (actual > 0) {
        ledger.push({
          action_type: reservation.action_type,
          provider: args.p_provider,
          credits_delta: -actual,
          metadata: args.p_metadata,
        });
      }
      return {
        data: [{ ...wallet, actual_deducted: actual, clamped: false }],
        error: null,
      };
    },
  };

  setCreditSettlementDbForTesting(db as Db);
  return { db: db as Db, wallet, ledger, reservations };
}

function geminiThemeResponse(theme = "Soft window light from the left, linen surfaces, muted sage palette.") {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ theme }) }] } }],
      // gemini-2.5-flash: 10k in = $0.003, 2k out = $0.005 -> $0.008 -> 8 credits
      usageMetadata: { promptTokenCount: 10_000, candidatesTokenCount: 2_000, thoughtsTokenCount: 0 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

const images = [
  { buffer: Buffer.from("img-one"), mimeType: "image/png" },
  { buffer: Buffer.from("img-two"), mimeType: "image/jpeg" },
];

describe("analyzeInspoTheme (Cloud vision)", () => {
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

  it("throws InsufficientCreditsError and never calls the provider when the Credit Wallet is empty", async () => {
    const { db, ledger } = createMockDb(0);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(analyzeInspoTheme(db, "ws-1", images)).rejects.toBeInstanceOf(InsufficientCreditsError);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ledger).toHaveLength(0);
  });

  it("sends the images inline with the key in a header, returns the theme and settles the reservation", async () => {
    const { db, ledger, reservations } = createMockDb(1000);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(geminiThemeResponse());

    const result = await analyzeInspoTheme(db, "ws-1", images);

    expect(result.theme).toBe("Soft window light from the left, linen surfaces, muted sage palette.");
    expect(result.creditsDeducted).toBe(8);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain("key=");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
    const body = JSON.parse(String(init.body));
    const parts = body.contents[0].parts;
    expect(parts[0].text).toContain('{"theme"');
    expect(parts.slice(1)).toEqual([
      { inlineData: { mimeType: "image/png", data: Buffer.from("img-one").toString("base64") } },
      { inlineData: { mimeType: "image/jpeg", data: Buffer.from("img-two").toString("base64") } },
    ]);

    expect(reservations).toHaveLength(1);
    expect(reservations[0]).toMatchObject({ action_type: "vision_copywriting", settled: true, actual: 8 });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      action_type: "vision_copywriting",
      credits_delta: -8,
      provider: "gemini-2.5-flash",
      metadata: expect.objectContaining({ kind: "theme_analysis", image_count: 2 }),
    });
  });

  it("releases the reservation at 0 and charges nothing when the provider fails", async () => {
    const { db, ledger, reservations } = createMockDb(1000);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("boom", { status: 500 }));

    await expect(analyzeInspoTheme(db, "ws-1", images)).rejects.toThrow(/theme analysis failed\. Gemini: HTTP 500/);
    expect(reservations[0]).toMatchObject({ settled: true, actual: 0 });
    expect(ledger).toHaveLength(0);
  });

  it("falls back to Gemini when OpenAI fails, under one shared deadline", async () => {
    process.env.OPENAI_API_KEY = "openai-key";
    const { db, reservations } = createMockDb(1000);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("down", { status: 503 }))
      .mockResolvedValueOnce(geminiThemeResponse("Warm dusk light."));

    const result = await analyzeInspoTheme(db, "ws-1", images);

    expect(result.theme).toBe("Warm dusk light.");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [openAiUrl, openAiInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const [geminiUrl, geminiInit] = fetchSpy.mock.calls[1] as [string, RequestInit];
    expect(openAiUrl).toContain("api.openai.com");
    expect(geminiUrl).toContain("generativelanguage.googleapis.com");
    expect(openAiInit.signal).toBeInstanceOf(AbortSignal);
    expect(geminiInit.signal).toBe(openAiInit.signal);
    expect(reservations[0]).toMatchObject({ settled: true, actual: 8 });
  });

  it("names both providers when OpenAI and Gemini both fail", async () => {
    process.env.OPENAI_API_KEY = "openai-key";
    const { db, reservations } = createMockDb(1000);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("x", { status: 500 }));

    await expect(analyzeInspoTheme(db, "ws-1", images)).rejects.toThrow(
      /OpenAI: HTTP 500 \| Gemini: HTTP 500/
    );
    expect(reservations[0]).toMatchObject({ settled: true, actual: 0 });
  });

  it("releases the reservation when the response has no theme", async () => {
    const { db, reservations } = createMockDb(1000);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }), { status: 200 })
    );

    await expect(analyzeInspoTheme(db, "ws-1", images)).rejects.toThrow(/theme/i);
    expect(reservations[0]).toMatchObject({ settled: true, actual: 0 });
  });

  it("fails before reserving when no Cloud vision key is configured", async () => {
    delete process.env.GEMINI_API_KEY;
    const { db, reservations } = createMockDb(1000);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(analyzeInspoTheme(db, "ws-1", images)).rejects.toThrow(/API key/);
    expect(reservations).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("API routes never spawn a child process", () => {
  it("has no spawn / defaultExecutor / child_process under src/app", () => {
    const root = path.resolve(__dirname, "../../src/app");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = fs.readFileSync(full, "utf8");
          if (/\bspawn\b|defaultExecutor|child_process|@\/cli\//.test(text)) offenders.push(full);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
