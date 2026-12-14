import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { resetBuiltRecords } from "@/services/copywriting-service";
import { MemoryStorageService, setStorageServiceForTesting } from "@/services/storage-service";

const WS = "11111111-1111-4111-8111-111111111111";
const OTHER_WS = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const P2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";

interface DeleteCall {
  table: string;
  filters: Array<{ op: string; col: string; val: unknown }>;
}

interface SceneRow {
  id: string;
  product_id: string;
  r2_key: string;
}

function createMockResetDb(opts: { productIds: string[]; sceneRows?: SceneRow[] }) {
  const deleteCalls: DeleteCall[] = [];
  const selectCalls: DeleteCall[] = [];
  const updatedRows: Array<{ table: string; payload: unknown }> = [];
  const order: string[] = [];

  const db = {
    from(table: string) {
      const filters: Array<{ op: string; col: string; val: unknown }> = [];
      let mode: "select" | "delete" | "update" = "select";
      let updatePayload: unknown = null;

      const chain = {
        select() {
          return chain;
        },
        delete() {
          mode = "delete";
          return chain;
        },
        update(payload: unknown) {
          mode = "update";
          updatePayload = payload;
          return chain;
        },
        eq(col: string, val: unknown) {
          filters.push({ op: "eq", col, val });
          return chain;
        },
        in(col: string, val: unknown) {
          filters.push({ op: "in", col, val });
          return chain;
        },
        is(col: string, val: unknown) {
          filters.push({ op: "is", col, val });
          return chain;
        },
        then(
          resolve: (value: { data?: unknown; count?: number; error: null }) => void
        ) {
          if (mode === "select" && table === "source_products") {
            resolve({ data: opts.productIds.map((id) => ({ id })), error: null });
            return;
          }
          if (mode === "select" && table === "scene_variants") {
            selectCalls.push({ table, filters: [...filters] });
            order.push("select:scene_variants");
            resolve({ data: opts.sceneRows ?? [], error: null });
            return;
          }
          if (mode === "delete") {
            deleteCalls.push({ table, filters: [...filters] });
            order.push(`delete:${table}`);
            const counts: Record<string, number> = {
              listing_drafts: 1,
              jobs: 2,
              scene_variants: opts.sceneRows?.length ?? 0,
              scene_prompt_packs: 1,
            };
            resolve({ count: counts[table] ?? 0, error: null });
            return;
          }
          if (mode === "update") {
            updatedRows.push({ table, payload: updatePayload });
            resolve({ data: null, error: null });
            return;
          }
          resolve({ data: [], error: null });
        },
      };

      return chain;
    },
  };

  return { db: db as never, deleteCalls, selectCalls, updatedRows, order };
}

describe("resetBuiltRecords", () => {
  let storage: MemoryStorageService;
  let deleteSpy: MockInstance<(key: string) => Promise<void>>;
  let logSpy: MockInstance<typeof console.log>;

  beforeEach(() => {
    storage = new MemoryStorageService();
    deleteSpy = vi.spyOn(storage, "delete");
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setStorageServiceForTesting(storage);
  });

  afterEach(() => {
    setStorageServiceForTesting(null);
    vi.restoreAllMocks();
  });

  it("deletes listing_drafts, jobs, scene_variants, and scene_prompt_packs for target products", async () => {
    const { db, deleteCalls } = createMockResetDb({ productIds: [P1] });

    const result = await resetBuiltRecords(db, WS, {
      productIds: [P1],
    });

    const deletedTables = deleteCalls.map((c) => c.table);
    expect(deletedTables).toEqual([
      "listing_drafts",
      "jobs",
      "scene_variants",
      "scene_prompt_packs",
    ]);

    for (const call of deleteCalls) {
      expect(call.filters).toContainEqual({
        op: "eq",
        col: "workspace_id",
        val: WS,
      });
      expect(call.filters).toContainEqual({
        op: "in",
        col: "product_id",
        val: [P1],
      });
    }

    expect(result).toEqual({
      resetProductCount: 1,
      deletedDrafts: 1,
      deletedJobs: 2,
      deletedScenes: 0,
      deletedPromptPacks: 1,
      deletedSceneObjects: 0,
    });
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("deletes the scene objects of the removed rows, only inside each product prefix, after the rows", async () => {
    const goodKeys = [
      `workspaces/${WS}/products/${P1}/scenes/v1.jpg`,
      `workspaces/${WS}/products/${P1}/scenes/v2.jpg`,
      `workspaces/${WS}/products/${P2}/scenes/v3.jpg`,
    ];
    const badKey = `workspaces/${OTHER_WS}/products/${P2}/scenes/stolen.jpg`;
    const sceneRows: SceneRow[] = [
      { id: "v1", product_id: P1, r2_key: goodKeys[0]! },
      { id: "v2", product_id: P1, r2_key: goodKeys[1]! },
      { id: "v3", product_id: P2, r2_key: goodKeys[2]! },
      { id: "v4", product_id: P2, r2_key: badKey },
    ];
    const { db, selectCalls, order } = createMockResetDb({ productIds: [P1, P2], sceneRows });
    deleteSpy.mockImplementation(async (key: string) => {
      order.push(`storage:${key}`);
    });

    const result = await resetBuiltRecords(db, WS, { productIds: [P1, P2] });

    expect(deleteSpy.mock.calls.map((c) => c[0]).sort()).toEqual([...goodKeys].sort());
    expect(deleteSpy).not.toHaveBeenCalledWith(badKey);
    expect(result.deletedSceneObjects).toBe(3);
    expect(result.deletedScenes).toBe(4);

    expect(selectCalls[0]?.filters).toContainEqual({ op: "eq", col: "workspace_id", val: WS });
    expect(selectCalls[0]?.filters).toContainEqual({ op: "in", col: "product_id", val: [P1, P2] });

    // Rows first, objects second (spec decision 9).
    const rowDelete = order.indexOf("delete:scene_variants");
    const firstObject = order.findIndex((o) => o.startsWith("storage:"));
    expect(order.indexOf("select:scene_variants")).toBeLessThan(rowDelete);
    expect(rowDelete).toBeLessThan(firstObject);

    const lines = logSpy.mock.calls.map((c) => String(c[0]));
    expect(lines).toContain(
      `[storage-delete] ws=${WS} product=${P1} keys=2 skipped=0 failed=0 dryRun=false reason=reset`
    );
    expect(lines).toContain(
      `[storage-delete] ws=${WS} product=${P2} keys=1 skipped=1 failed=0 dryRun=false reason=reset`
    );
  });
});
