import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStorageService, setStorageServiceForTesting } from "@/services/storage-service";
import {
  MemoryStorageUsageStore,
  setStorageUsageStoreForTesting,
} from "@/services/storage-quota-service";
import { purgeExpiredTrash } from "@/services/trash-purge-service";
import { GET, maxDuration, runtime } from "@/app/api/cron/storage-maintenance/route";

// Never let a unit test run the real purge: it would reach the shared local database.
vi.mock("@/services/trash-purge-service", () => ({ purgeExpiredTrash: vi.fn() }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => ({}) }));

const PURGE_RESULT = { candidates: 1, purged: 1, failed: 0, restored: 0, bytes: 40, dryRun: false, products: [] };

const WS_A = "11111111-1111-4111-8111-111111111111";
const SECRET = "test-cron-secret-0123456789";
const URL_BASE = "http://localhost/api/cron/storage-maintenance";

function request(url: string, auth?: string) {
  return new Request(url, { headers: auth ? { authorization: auth } : {} });
}

describe("GET /api/cron/storage-maintenance", () => {
  const prevSecret = process.env.CRON_SECRET;
  let storage: MemoryStorageService;
  let store: MemoryStorageUsageStore;

  beforeEach(async () => {
    process.env.CRON_SECRET = SECRET;
    storage = new MemoryStorageService();
    await storage.upload({ key: `workspaces/${WS_A}/products/p/raw/a.jpg`, body: Buffer.alloc(40) });
    store = new MemoryStorageUsageStore({
      quotaBytes: 1_000,
      bucketMaxBytes: 10_000,
      bucketMaxObjects: 100,
    });
    setStorageServiceForTesting(storage);
    setStorageUsageStoreForTesting(store);
    vi.mocked(purgeExpiredTrash).mockReset().mockResolvedValue(PURGE_RESULT);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    setStorageServiceForTesting(null);
    setStorageUsageStoreForTesting(null);
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
    vi.restoreAllMocks();
  });

  it("runs on Node with a 300 s limit", () => {
    expect(runtime).toBe("nodejs");
    expect(maxDuration).toBe(300);
  });

  it.each([
    ["no header", undefined],
    ["wrong secret", "Bearer nope"],
    ["same length wrong secret", `Bearer ${"x".repeat(SECRET.length)}`],
    ["no Bearer prefix", SECRET],
  ])("returns 401 and does no listing with %s", async (_label, auth) => {
    const listSpy = vi.spyOn(storage, "list");
    const res = await GET(request(URL_BASE, auth));
    expect(res.status).toBe(401);
    expect(listSpy).not.toHaveBeenCalled();
    expect(purgeExpiredTrash).not.toHaveBeenCalled();
    expect(await store.get(WS_A)).toEqual({ bytes: 0, objects: 0 });
  });

  it("returns 401 when CRON_SECRET is unset, even with a header", async () => {
    delete process.env.CRON_SECRET;
    const listSpy = vi.spyOn(storage, "list");
    const res = await GET(request(URL_BASE, "Bearer undefined"));
    expect(res.status).toBe(401);
    const empty = await GET(request(URL_BASE, "Bearer "));
    expect(empty.status).toBe(401);
    expect(listSpy).not.toHaveBeenCalled();
    expect(purgeExpiredTrash).not.toHaveBeenCalled();
  });

  it("with the secret, reconciles and returns the result", async () => {
    const res = await GET(request(URL_BASE, `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.dryRun).toBe(false);
    expect(body.reconcile.totalBytes).toBe(40);
    expect(await store.get(WS_A)).toEqual({ bytes: 40, objects: 1 });
  });

  it("empties expired Trash before it reconciles, so the counters reflect the purge", async () => {
    vi.mocked(purgeExpiredTrash).mockImplementation(async (_db, purgeStorage) => {
      for (const { key } of await purgeStorage.list("")) await purgeStorage.delete(key);
      return PURGE_RESULT;
    });
    const res = await GET(request(URL_BASE, `Bearer ${SECRET}`));
    const body = await res.json();
    expect(body.trashPurge).toEqual(PURGE_RESULT);
    expect(body.reconcile.totalBytes).toBe(0);
    expect(vi.mocked(purgeExpiredTrash).mock.calls[0]![2]).toEqual({ dryRun: false });
    expect(await store.get(WS_A)).toEqual({ bytes: 0, objects: 0 });
  });

  it("?dryRun=1 returns the diff and writes nothing", async () => {
    const setSpy = vi.spyOn(store, "setUsage");
    const res = await GET(request(`${URL_BASE}?dryRun=1`, `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dryRun).toBe(true);
    expect(vi.mocked(purgeExpiredTrash).mock.calls[0]![2]).toEqual({ dryRun: true });
    expect(body.reconcile.changed).toHaveLength(1);
    expect(setSpy).not.toHaveBeenCalled();
    expect(await store.get(WS_A)).toEqual({ bytes: 0, objects: 0 });
  });
});
