import { afterEach, describe, expect, it, vi } from "vitest";
import { listJobs } from "@/services/copywriting-service";
import type { Db } from "@/services/errors";

const FRESH = () => new Date().toISOString();
const STALE = () => new Date(Date.now() - 20 * 60 * 1000).toISOString();

function fakeDb(rows: Array<Record<string, unknown>>, rpcError: string | null = null) {
  const rpc = vi.fn(async () =>
    rpcError ? { data: null, error: { message: rpcError } } : { data: 1, error: null }
  );
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    then: (resolve: any, reject: any) =>
      Promise.resolve({ data: rows, error: null }).then(resolve, reject),
  };
  return { db: { from: () => builder, rpc } as unknown as Db, rpc };
}

describe("job lease on reads", () => {
  afterEach(() => vi.restoreAllMocks());

  it("does not call reclaim_stale_jobs when no listed job is stale", async () => {
    const { db, rpc } = fakeDb([
      { id: "j1", status: "processing", updated_at: FRESH() },
      { id: "j2", status: "failed", updated_at: STALE() },
    ]);
    const jobs = await listJobs(db, "ws-1");
    expect(jobs).toHaveLength(2);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reclaims when a listed processing job is stale", async () => {
    const { db, rpc } = fakeDb([{ id: "j1", status: "processing", updated_at: STALE() }]);
    await listJobs(db, "ws-1");
    expect(rpc).toHaveBeenCalledWith("reclaim_stale_jobs", { p_workspace_id: "ws-1" });
  });

  it("still returns the jobs when reclaim_stale_jobs errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, rpc } = fakeDb([{ id: "j1", status: "processing", updated_at: STALE() }], "boom");
    const jobs = await listJobs(db, "ws-1");
    expect(rpc).toHaveBeenCalled();
    expect(jobs.map((j) => j.id)).toEqual(["j1"]);
  });
});
