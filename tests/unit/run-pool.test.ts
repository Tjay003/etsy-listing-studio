import { describe, expect, it } from "vitest";
import { runPool } from "@/lib/run-pool";
import { ensureOk, summarizeBatch } from "@/lib/batch-summary";

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("runPool", () => {
  it("never runs more than `limit` tasks at once", async () => {
    let active = 0;
    let peak = 0;
    await runPool(Array.from({ length: 10 }, (_, i) => i), 3, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await delay(5 + (n % 3) * 3);
      active -= 1;
    });
    expect(peak).toBe(3);
  });

  it("returns results in input order", async () => {
    const results = await runPool([30, 5, 15, 1], 2, async (ms) => {
      await delay(ms);
      return ms;
    });
    expect(results).toEqual([
      { status: "fulfilled", value: 30 },
      { status: "fulfilled", value: 5 },
      { status: "fulfilled", value: 15 },
      { status: "fulfilled", value: 1 },
    ]);
  });

  it("keeps going when one task rejects", async () => {
    const seen: number[] = [];
    const results = await runPool([1, 2, 3, 4], 2, async (n) => {
      if (n === 2) throw new Error("boom");
      seen.push(n);
      return n;
    });
    expect(seen.sort()).toEqual([1, 3, 4]);
    expect(results.map((r) => r.status)).toEqual([
      "fulfilled",
      "rejected",
      "fulfilled",
      "fulfilled",
    ]);
  });

  it("handles an empty list", async () => {
    expect(await runPool([], 3, async () => 1)).toEqual([]);
  });
});

const ok = { status: "fulfilled", value: undefined } as const;
const fail = (message: string) =>
  ({ status: "rejected", reason: new Error(message) }) as const;

describe("summarizeBatch", () => {
  const titles = {
    ok: (n: number) => `Queued copywriting for ${n} products`,
    failed: "Batch copywriting failed",
  };

  it("uses the ok tone when every request succeeded", () => {
    expect(summarizeBatch([ok, ok, ok], titles)).toEqual({
      tone: "ok",
      title: "Queued copywriting for 3 products",
      succeeded: 3,
      failed: 0,
    });
  });

  it("reports how many failed and why when some failed", () => {
    const summary = summarizeBatch(
      [ok, fail("not enough credits"), ok, fail("not enough credits")],
      titles
    );
    expect(summary).toEqual({
      tone: "info",
      title: "2 queued, 2 failed",
      detail: "not enough credits (2)",
      succeeded: 2,
      failed: 2,
    });
  });

  it("groups different reasons, most common first", () => {
    const summary = summarizeBatch(
      [fail("timeout"), fail("not enough credits"), fail("not enough credits"), ok],
      titles
    );
    expect(summary.detail).toBe("not enough credits (2), timeout (1)");
  });

  it("never uses the ok tone when every request failed", () => {
    const summary = summarizeBatch(
      [fail("not enough credits"), fail("timeout"), fail("not enough credits")],
      titles
    );
    expect(summary).toEqual({
      tone: "error",
      title: "Batch copywriting failed",
      detail: "3 failed: not enough credits (2)",
      succeeded: 0,
      failed: 3,
    });
  });

  it("falls back to a generic reason for non-Error rejections", () => {
    const summary = summarizeBatch(
      [{ status: "rejected", reason: "weird" }],
      titles
    );
    expect(summary.detail).toBe("1 failed: Request failed (1)");
  });
});

describe("ensureOk", () => {
  it("passes an ok response through", async () => {
    const res = new Response("{}", { status: 202 });
    expect(await ensureOk(res)).toBe(res);
  });

  it("throws the API's JSON error message", async () => {
    const res = Response.json(
      { error: "not enough credits", code: "insufficient_credits" },
      { status: 402 }
    );
    await expect(ensureOk(res)).rejects.toThrow("not enough credits");
  });

  it("falls back to the status when the body is not JSON", async () => {
    await expect(ensureOk(new Response("oops", { status: 504 }))).rejects.toThrow(
      "Request failed (HTTP 504)"
    );
  });
});
