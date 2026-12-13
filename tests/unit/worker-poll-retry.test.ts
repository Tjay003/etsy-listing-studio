import { describe, it, expect, vi } from "vitest";
import { pollBackoffMs, runHttpWorker, type CommandExecutor } from "@/cli/worker";

const httpOpts = {
  once: false,
  provider: "agy" as const,
  workspaceId: "ws-1",
  pollMs: 1,
  apiUrl: "https://cloud.example.com",
  token: "els_wk_test_token",
};

const noExec: CommandExecutor = vi.fn(async () => ({ code: 1, stdout: "", stderr: "unused" }));

describe("worker poll retry", () => {
  it("backs off from pollMs, doubling up to 60 seconds", () => {
    expect(pollBackoffMs(5000, 1)).toBe(5000);
    expect(pollBackoffMs(5000, 2)).toBe(10_000);
    expect(pollBackoffMs(5000, 4)).toBe(40_000);
    expect(pollBackoffMs(5000, 5)).toBe(60_000);
    expect(pollBackoffMs(5000, 50)).toBe(60_000);
  });

  it("HTTP worker keeps polling after a network error, and stops on a rejected token", async () => {
    const logs: string[] = [];
    let claims = 0;
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.endsWith("/jobs/claim-next")) throw new Error(`unexpected ${url}`);
      claims++;
      if (claims === 1) throw new TypeError("fetch failed");
      if (claims === 2) return new Response("bad gateway", { status: 502 });
      if (claims === 3) return new Response(JSON.stringify({ ok: true, job: null }), { status: 200 });
      return new Response(JSON.stringify({ error: "Invalid worker token" }), { status: 401 });
    }) as unknown as typeof fetch;

    await expect(
      runHttpWorker(httpOpts, noExec, (m) => logs.push(m), fetchFn),
    ).rejects.toThrow(/Invalid worker token/);

    expect(claims).toBe(4);
    expect(logs.filter((l) => l.startsWith("[poll error]"))).toHaveLength(2);
    expect(logs[0]).toMatch(/fetch failed/);
  });

  it("HTTP worker in --once mode still reports a poll error", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    await expect(
      runHttpWorker({ ...httpOpts, once: true }, noExec, () => {}, fetchFn),
    ).rejects.toThrow(/fetch failed/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
