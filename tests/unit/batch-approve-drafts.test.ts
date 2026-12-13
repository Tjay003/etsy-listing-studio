import { describe, expect, it } from "vitest";
import { batchApproveLatestDrafts } from "@/services/copywriting-service";

function createMockBatchApproveDb(
  draftRows: Array<{
    id: string;
    product_id: string;
    version: number;
    review_status: string;
  }>
) {
  const updates: Array<{
    table: string;
    payload: Record<string, unknown>;
    filters: Array<{ op: string; col: string; val: unknown }>;
  }> = [];

  const db = {
    from(table: string) {
      let mode: "select" | "update" = "select";
      let updatePayload: Record<string, unknown> = {};
      const filters: Array<{ op: string; col: string; val: unknown }> = [];

      const chain = {
        select() {
          mode = "select";
          return chain;
        },
        update(payload: Record<string, unknown>) {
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
        order() {
          return chain;
        },
        then(resolve: (val: { data?: unknown; error: null }) => void) {
          if (mode === "select" && table === "listing_drafts") {
            const sorted = [...draftRows].sort((a, b) => b.version - a.version);
            resolve({ data: sorted, error: null });
            return;
          }
          if (mode === "update") {
            updates.push({ table, payload: updatePayload, filters: [...filters] });
            resolve({ error: null });
            return;
          }
          resolve({ data: [], error: null });
        },
      };

      return chain;
    },
  };

  return { db: db as never, updates };
}

describe("batchApproveLatestDrafts", () => {
  it("approves only the highest-version draft per product and skips products without drafts", async () => {
    const { db, updates } = createMockBatchApproveDb([
      { id: "draft-1-v1", product_id: "prod-1", version: 1, review_status: "needs_review" },
      { id: "draft-1-v2", product_id: "prod-1", version: 2, review_status: "needs_review" },
      { id: "draft-2-v1", product_id: "prod-2", version: 1, review_status: "needs_review" },
    ]);

    const result = await batchApproveLatestDrafts(
      db,
      "ws-1",
      ["prod-1", "prod-2", "prod-3"],
      "Trusted batch"
    );

    expect(result).toEqual({
      approvedProductIds: ["prod-1", "prod-2"],
      approvedCount: 2,
      skippedCount: 1,
    });

    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({
      table: "listing_drafts",
      payload: { review_status: "approved", review_note: "Trusted batch" },
    });
    expect(updates[0].filters).toContainEqual({
      op: "in",
      col: "id",
      val: ["draft-1-v2", "draft-2-v1"],
    });

    expect(updates[1]).toMatchObject({
      table: "source_products",
      payload: { status: "approved" },
    });
    expect(updates[1].filters).toContainEqual({
      op: "in",
      col: "id",
      val: ["prod-1", "prod-2"],
    });
  });
});
