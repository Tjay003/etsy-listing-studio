import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { MemoryStorageService } from "@/services/storage-service";
import {
  MemoryStorageUsageStore,
  reconcileStorageUsage,
} from "@/services/storage-quota-service";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const WS_C = "33333333-3333-4333-8333-333333333333";
const P1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";

const LIMITS = { quotaBytes: 10_000, bucketMaxBytes: 100_000, bucketMaxObjects: 1_000 };

async function seed(storage: MemoryStorageService) {
  await storage.upload({ key: `workspaces/${WS_A}/products/${P1}/raw/0_a.jpg`, body: Buffer.alloc(100) });
  await storage.upload({ key: `workspaces/${WS_A}/products/${P1}/scenes/v.jpg`, body: Buffer.alloc(50) });
  await storage.upload({ key: `workspaces/${WS_B}/shop-profiles/s/slot-templates/x.png`, body: Buffer.alloc(30) });
  await storage.upload({ key: "misc/x", body: Buffer.alloc(7) });
}

describe("reconcileStorageUsage", () => {
  let storage: MemoryStorageService;
  let store: MemoryStorageUsageStore;
  let logSpy: MockInstance<typeof console.log>;

  beforeEach(async () => {
    storage = new MemoryStorageService();
    store = new MemoryStorageUsageStore(LIMITS);
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await seed(storage);
    // Drifted counters: A is low, C has a stale row with no objects left.
    await store.tryAdd(WS_A, 10, 1);
    await store.tryAdd(WS_C, 500, 4);
  });

  afterEach(() => vi.restoreAllMocks());

  it("sets exact per-Workspace sums, counts unattributed keys and zeroes stale counters", async () => {
    const result = await reconcileStorageUsage(storage, store, { dryRun: false });

    expect(await store.get(WS_A)).toEqual({ bytes: 150, objects: 2 });
    expect(await store.get(WS_B)).toEqual({ bytes: 30, objects: 1 });
    expect(await store.get(WS_C)).toEqual({ bytes: 0, objects: 0 });

    expect(result.workspaces).toBe(2);
    expect(result.totalBytes).toBe(180);
    expect(result.totalObjects).toBe(3);
    expect(result.unattributedBytes).toBe(7);
    expect(result.dryRun).toBe(false);
    const changed = Object.fromEntries(result.changed.map((c) => [c.workspaceId, c]));
    expect(changed[WS_A]).toEqual({
      workspaceId: WS_A,
      before: { bytes: 10, objects: 1 },
      after: { bytes: 150, objects: 2 },
    });
    expect(changed[WS_B]?.before).toEqual({ bytes: 0, objects: 0 });
    expect(changed[WS_C]?.after).toEqual({ bytes: 0, objects: 0 });
    expect(result.changed).toHaveLength(3);

    const lines = logSpy.mock.calls.map((c) => String(c[0]));
    expect(lines).toContain(
      "[storage-reconcile] workspaces=2 bytes=180 objects=3 unattributed=7 changed=3 dryRun=false"
    );
  });

  it("dry run writes nothing and still returns the diff", async () => {
    const setSpy = vi.spyOn(store, "setUsage");
    const result = await reconcileStorageUsage(storage, store, { dryRun: true });

    expect(setSpy).not.toHaveBeenCalled();
    expect(await store.get(WS_A)).toEqual({ bytes: 10, objects: 1 });
    expect(await store.get(WS_C)).toEqual({ bytes: 500, objects: 4 });
    expect(result.dryRun).toBe(true);
    expect(result.changed).toHaveLength(3);
    expect(String(logSpy.mock.calls.at(-1)?.[0])).toContain("dryRun=true");
  });

  it("an unchanged counter is not reported as changed", async () => {
    await reconcileStorageUsage(storage, store, { dryRun: false });
    const again = await reconcileStorageUsage(storage, store, { dryRun: false });
    expect(again.changed).toEqual([]);
  });

  it("lists the whole bucket exactly once", async () => {
    const listSpy = vi.spyOn(storage, "list");
    await reconcileStorageUsage(storage, store, { dryRun: true });
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(listSpy).toHaveBeenCalledWith("");
  });
});
