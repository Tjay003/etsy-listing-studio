import { describe, expect, it } from "vitest";
import { loadCatalogProductStatus } from "@/services/product-status-service";
import type { Db } from "@/services/errors";

describe("loadCatalogProductStatus", () => {
  it("queries embedded approved_draft and sets hasApprovedDraft accurately", async () => {
    const ops: string[] = [];
    let selectClause = "";

    const rows = [
      {
        id: "prod-1",
        latest_draft: [{ version: 2, review_status: "pending" }],
        approved_draft: [{ id: "draft-v1" }],
        copy_job: [],
        prompts_job: [],
        scene_prompt_packs: [{ count: 0 }],
        scene_variants: [{ count: 0 }],
      },
      {
        id: "prod-2",
        latest_draft: [{ version: 1, review_status: "pending" }],
        approved_draft: [],
        copy_job: [],
        prompts_job: [],
        scene_prompt_packs: [{ count: 0 }],
        scene_variants: [{ count: 0 }],
      },
    ];

    const db = {
      from(table: string) {
        ops.push(`from:${table}`);
        const chain = {
          select(cols: string) {
            selectClause = cols;
            return chain;
          },
          eq(col: string, val: unknown) {
            ops.push(`eq:${col}=${String(val)}`);
            return chain;
          },
          in(col: string, vals: unknown[]) {
            ops.push(`in:${col}=${vals.join(",")}`);
            return chain;
          },
          order(col: string, opts?: { referencedTable?: string }) {
            ops.push(`order:${opts?.referencedTable ?? "root"}.${col}`);
            return chain;
          },
          limit(n: number, opts?: { referencedTable?: string }) {
            ops.push(`limit:${opts?.referencedTable ?? "root"}=${n}`);
            return chain;
          },
          then(resolve: (val: { data: typeof rows; error: null }) => unknown) {
            return Promise.resolve({ data: rows, error: null }).then(resolve);
          },
        };
        return chain;
      },
    } as unknown as Db;

    const map = await loadCatalogProductStatus(db, "ws-1", "shop-1");

    expect(selectClause).toContain("approved_draft:listing_drafts(id)");
    expect(ops).toContain("eq:approved_draft.review_status=approved");
    expect(ops).toContain("limit:approved_draft=1");

    expect(map.get("prod-1")?.hasApprovedDraft).toBe(true);
    expect(map.get("prod-1")?.latestDraft?.review_status).toBe("pending");
    expect(map.get("prod-2")?.hasApprovedDraft).toBe(false);
  });
});
