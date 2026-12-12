import { describe, expect, it } from "vitest";
import { resetBuiltRecords } from "@/services/copywriting-service";

interface DeleteCall {
  table: string;
  filters: Array<{ op: string; col: string; val: unknown }>;
}

function createMockResetDb() {
  const deleteCalls: DeleteCall[] = [];
  const updatedRows: Array<{ table: string; payload: unknown }> = [];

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
            resolve({ data: [{ id: "prod-1" }], error: null });
            return;
          }
          if (mode === "delete") {
            deleteCalls.push({ table, filters: [...filters] });
            const counts: Record<string, number> = {
              listing_drafts: 1,
              jobs: 2,
              scene_variants: 0,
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

  return { db: db as never, deleteCalls, updatedRows };
}

describe("resetBuiltRecords", () => {
  it("deletes listing_drafts, jobs, scene_variants, and scene_prompt_packs for target products", async () => {
    const { db, deleteCalls } = createMockResetDb();

    const result = await resetBuiltRecords(db, "ws-1", {
      productIds: ["prod-1"],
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
        val: "ws-1",
      });
      expect(call.filters).toContainEqual({
        op: "in",
        col: "product_id",
        val: ["prod-1"],
      });
    }

    expect(result).toEqual({
      resetProductCount: 1,
      deletedDrafts: 1,
      deletedJobs: 2,
      deletedScenes: 0,
      deletedPromptPacks: 1,
    });
  });
});
