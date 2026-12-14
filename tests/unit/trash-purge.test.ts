import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { TRASH_RETENTION_DAYS, trashCutoff } from "@/lib/trash-retention";
import { MemoryStorageService } from "@/services/storage-service";
import { ValidationError, type Db } from "@/services/errors";
import { purgeExpiredTrash, purgeProductForever } from "@/services/trash-purge-service";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const P2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const P3 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const NOW = new Date("2026-12-31T03:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

interface Row {
  id: string;
  workspace_id: string;
  trashed_at: string | null;
}

/** Just enough of the query builder to apply the real filters to in-memory `source_products` rows. */
function fakeDb(rows: Row[], hooks: { beforeDelete?: () => void; deleteError?: string } = {}) {
  const state = { rows, deleteCalls: 0 };
  const from = (table: string) => {
    expect(table).toBe("source_products");
    const filters: Array<(r: Row) => boolean> = [];
    let isDelete = false;
    let max = Infinity;
    const run = () => {
      if (isDelete) hooks.beforeDelete?.();
      if (isDelete && hooks.deleteError) {
        return { data: null, count: null, error: { message: hooks.deleteError } };
      }
      const hit = state.rows.filter((r) => filters.every((f) => f(r)));
      if (isDelete) state.rows = state.rows.filter((r) => !hit.includes(r));
      const data = [...hit]
        .sort((a, b) => String(a.trashed_at).localeCompare(String(b.trashed_at)))
        .slice(0, max);
      return { data, count: hit.length, error: null };
    };
    const q = {
      select: () => q,
      delete: () => {
        isDelete = true;
        state.deleteCalls += 1;
        return q;
      },
      eq: (col: keyof Row, value: string) => (filters.push((r) => r[col] === value), q),
      not: (col: keyof Row) => (filters.push((r) => r[col] !== null), q),
      lt: (col: keyof Row, value: string) =>
        (filters.push((r) => r[col] !== null && Date.parse(r[col]!) < Date.parse(value)), q),
      order: () => q,
      limit: (n: number) => ((max = n), q),
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return q;
  };
  return { db: { from } as unknown as Db, state };
}

const key = (ws: string, pid: string, name: string) => `workspaces/${ws}/products/${pid}/${name}`;

describe("trashCutoff", () => {
  it("is 30 days before now", () => {
    expect(TRASH_RETENTION_DAYS).toBe(30);
    expect(trashCutoff(NOW)).toBe("2026-12-01T03:00:00.000Z");
  });
});

describe("trash purge", () => {
  let storage: MemoryStorageService;
  let deleteSpy: MockInstance<(key: string) => Promise<void>>;
  let logSpy: MockInstance<typeof console.log>;
  const prevDryRun = process.env.STORAGE_DELETE_DRY_RUN;

  const put = (...keys: string[]) =>
    Promise.all(keys.map((k) => storage.upload({ key: k, body: Buffer.alloc(10) })));
  const deletedKeys = () => deleteSpy.mock.calls.map((c) => c[0]).sort();
  const logLines = (tag: string) =>
    logSpy.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith(tag));

  beforeEach(() => {
    storage = new MemoryStorageService();
    deleteSpy = vi.spyOn(storage, "delete");
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.STORAGE_DELETE_DRY_RUN;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevDryRun === undefined) delete process.env.STORAGE_DELETE_DRY_RUN;
    else process.env.STORAGE_DELETE_DRY_RUN = prevDryRun;
  });

  const purgeP1 = (db: Db, extra: { cutoffIso?: string | null; dryRun?: boolean } = {}) =>
    purgeProductForever(db, storage, {
      workspaceId: WS_A,
      productId: P1,
      cutoffIso: null,
      reason: "trash-purge",
      ...extra,
    });

  it("deletes only keys under that product's prefix, then only that row", async () => {
    const own = [key(WS_A, P1, "raw/0_a.jpg"), key(WS_A, P1, "scenes/orphan.jpg")];
    const others = [
      key(WS_A, `${P1}0`, "raw/lookalike.jpg"),
      key(WS_A, P2, "raw/other-product.jpg"),
      key(WS_B, P1, "raw/other-workspace.jpg"),
      `workspaces/${WS_A}/shop-profiles/${P1}/slot-templates/hero.png`,
    ];
    const traversal = `${key(WS_A, P1, "")}../${P2}/raw/x.jpg`;
    await put(...own, ...others, traversal);
    const { db, state } = fakeDb([
      { id: P1, workspace_id: WS_A, trashed_at: daysAgo(31) },
      { id: P2, workspace_id: WS_A, trashed_at: daysAgo(31) },
      { id: P1, workspace_id: WS_B, trashed_at: daysAgo(31) },
    ]);

    const res = await purgeP1(db);

    expect(deletedKeys()).toEqual([...own].sort());
    for (const k of [...others, traversal]) expect(await storage.stat(k)).not.toBeNull();
    expect(res).toEqual({ outcome: "purged", objectsDeleted: 2, bytesDeleted: 20, rowDeleted: true });
    expect(state.rows.map((r) => `${r.workspace_id}/${r.id}`)).toEqual([`${WS_A}/${P2}`, `${WS_B}/${P1}`]);
    expect(logLines("[storage-delete]")).toHaveLength(1);
    expect(logLines("[storage-delete]")[0]).toContain("reason=trash-purge");
  });

  it.each(["", "p-1", "../x", `${P1}0`, `${P1}/..`])(
    "rejects the non-UUID id %j before touching storage or rows",
    async (bad) => {
      const { db, state } = fakeDb([{ id: bad, workspace_id: WS_A, trashed_at: daysAgo(31) }]);
      const call = (workspaceId: string, productId: string) =>
        purgeProductForever(db, storage, { workspaceId, productId, cutoffIso: null, reason: "trash-purge" });
      await expect(call(WS_A, bad)).rejects.toThrow(ValidationError);
      await expect(call(bad, P1)).rejects.toThrow(ValidationError);
      expect(deleteSpy).not.toHaveBeenCalled();
      expect(state.deleteCalls).toBe(0);
    }
  );

  it("uses the stored ids, so an upper-case id still finds (and only finds) the product's files", async () => {
    await put(key(WS_A, P1, "raw/a.jpg"));
    const row = { id: P1, workspace_id: WS_A, trashed_at: daysAgo(31) };
    const { db } = fakeDb([row]);
    // Postgres matches uuids case-insensitively; storage keys do not.
    const from = db.from.bind(db);
    vi.spyOn(db, "from").mockImplementation(((t: never) => {
      const q = from(t) as unknown as { eq: (c: string, v: string) => unknown };
      const eq = q.eq;
      q.eq = (c, v) => eq(c, v.toLowerCase());
      return q;
    }) as never);
    const res = await purgeProductForever(db, storage, {
      workspaceId: WS_A,
      productId: P1.toUpperCase(),
      cutoffIso: null,
      reason: "delete-forever",
    });
    expect(deletedKeys()).toEqual([key(WS_A, P1, "raw/a.jpg")]);
    expect(res.outcome).toBe("purged");
  });

  it.each([
    ["not trashed", null, null],
    ["trashed 29 days ago, 30-day cutoff", daysAgo(29), trashCutoff(NOW)],
  ])("touches nothing when the product is %s", async (_label, trashed_at, cutoffIso) => {
    await put(key(WS_A, P1, "raw/a.jpg"));
    const { db, state } = fakeDb([{ id: P1, workspace_id: WS_A, trashed_at }]);
    const res = await purgeP1(db, { cutoffIso });
    expect(res).toEqual({ outcome: "restored", objectsDeleted: 0, bytesDeleted: 0, rowDeleted: false });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(state.rows).toHaveLength(1);
  });

  it("keeps the row when the product is restored between the object and row deletes", async () => {
    await put(key(WS_A, P1, "raw/a.jpg"));
    const row: Row = { id: P1, workspace_id: WS_A, trashed_at: daysAgo(31) };
    const { db, state } = fakeDb([row], { beforeDelete: () => (row.trashed_at = null) });
    const res = await purgeP1(db, { cutoffIso: trashCutoff(NOW) });
    expect(res.outcome).toBe("restored");
    expect(res.rowDeleted).toBe(false);
    expect(state.rows).toEqual([row]);
    expect(logLines("[trash-purge] restored-during-purge")).toHaveLength(1);
  });

  it("keeps the row when any object fails to delete, and finishes on the next run", async () => {
    await put(key(WS_A, P1, "raw/a.jpg"), key(WS_A, P1, "raw/b.jpg"));
    deleteSpy.mockRejectedValueOnce(new Error("R2 down"));
    const { db, state } = fakeDb([{ id: P1, workspace_id: WS_A, trashed_at: daysAgo(31) }]);

    const first = await purgeP1(db);
    expect(first).toEqual({ outcome: "failed", objectsDeleted: 1, bytesDeleted: 10, rowDeleted: false });
    expect(state.deleteCalls).toBe(0);

    const second = await purgeP1(db);
    expect(second.outcome).toBe("purged");
    expect(state.rows).toEqual([]);
  });

  it.each(["option", "STORAGE_DELETE_DRY_RUN"])("dry run by %s deletes no object and no row, and logs", async (how) => {
    if (how !== "option") process.env.STORAGE_DELETE_DRY_RUN = "true";
    await put(key(WS_A, P1, "raw/a.jpg"));
    const { db, state } = fakeDb([{ id: P1, workspace_id: WS_A, trashed_at: daysAgo(31) }]);

    const res = await purgeExpiredTrash(db, storage, { now: NOW, dryRun: how === "option" });

    expect(deleteSpy).not.toHaveBeenCalled();
    expect(state.deleteCalls).toBe(0);
    expect(state.rows).toHaveLength(1);
    expect(res).toMatchObject({ dryRun: true, candidates: 1, purged: 0, failed: 0, bytes: 10 });
    expect(res.products).toEqual([
      { workspaceId: WS_A, productId: P1, trashedAt: daysAgo(31), outcome: "dry-run", objects: 1, bytes: 10 },
    ]);
    expect(logLines("[storage-delete]")[0]).toContain("dryRun=true reason=trash-purge");
    expect(logLines("[trash-purge]")).toEqual([
      "[trash-purge] candidates=1 purged=0 failed=0 restored=0 bytes=10 dryRun=true",
    ]);
  });

  it("purges 31 days, keeps 29 days and live products, across Workspaces", async () => {
    await put(
      key(WS_A, P1, "raw/a.jpg"),
      key(WS_A, P2, "raw/a.jpg"),
      key(WS_A, P3, "raw/a.jpg"),
      key(WS_B, P1, "raw/a.jpg")
    );
    const { db, state } = fakeDb([
      { id: P1, workspace_id: WS_A, trashed_at: daysAgo(31) },
      { id: P2, workspace_id: WS_A, trashed_at: daysAgo(29) },
      { id: P3, workspace_id: WS_A, trashed_at: null },
      { id: P1, workspace_id: WS_B, trashed_at: daysAgo(40) },
    ]);
    const res = await purgeExpiredTrash(db, storage, { now: NOW });
    expect(res).toMatchObject({ candidates: 2, purged: 2, failed: 0, restored: 0, bytes: 20, dryRun: false });
    expect(deletedKeys()).toEqual([key(WS_A, P1, "raw/a.jpg"), key(WS_B, P1, "raw/a.jpg")]);
    expect(state.rows.map((r) => r.id)).toEqual([P2, P3]);
    expect(logLines("[trash-purge]")).toEqual([
      "[trash-purge] candidates=2 purged=2 failed=0 restored=0 bytes=20 dryRun=false",
    ]);
  });

  it("one product's storage error does not stop the next product", async () => {
    await put(key(WS_A, P1, "raw/a.jpg"), key(WS_A, P2, "raw/a.jpg"), key(WS_A, P3, "raw/a.jpg"));
    const list = storage.list.bind(storage);
    vi.spyOn(storage, "list").mockImplementation(async (prefix) => {
      if (prefix.includes(P1)) throw new Error("list failed");
      return list(prefix);
    });
    deleteSpy.mockRejectedValueOnce(new Error("delete failed")); // P2, the next oldest
    const { db, state } = fakeDb([
      { id: P1, workspace_id: WS_A, trashed_at: daysAgo(40) },
      { id: P2, workspace_id: WS_A, trashed_at: daysAgo(39) },
      { id: P3, workspace_id: WS_A, trashed_at: daysAgo(38) },
    ]);
    const res = await purgeExpiredTrash(db, storage, { now: NOW });
    expect(res).toMatchObject({ candidates: 3, purged: 1, failed: 2 });
    expect(state.rows.map((r) => r.id)).toEqual([P1, P2]);
  });

  it("counts a row delete error as failed", async () => {
    const { db } = fakeDb([{ id: P1, workspace_id: WS_A, trashed_at: daysAgo(31) }], { deleteError: "db down" });
    const res = await purgeExpiredTrash(db, storage, { now: NOW });
    expect(res).toMatchObject({ candidates: 1, purged: 0, failed: 1 });
  });

  it("takes at most `limit` products, oldest first, and starts none after the time budget", async () => {
    const rows = [
      { id: P1, workspace_id: WS_A, trashed_at: daysAgo(31) },
      { id: P2, workspace_id: WS_A, trashed_at: daysAgo(50) },
    ];
    const late = fakeDb([...rows]);
    const none = await purgeExpiredTrash(late.db, storage, { now: NOW, timeBudgetMs: 0 });
    expect(none).toMatchObject({ candidates: 2, purged: 0, failed: 0 });
    expect(late.state.rows).toHaveLength(2);

    const { db, state } = fakeDb([...rows]);
    await purgeExpiredTrash(db, storage, { now: NOW, limit: 1 });
    expect(state.rows.map((r) => r.id)).toEqual([P1]);
  });
});
