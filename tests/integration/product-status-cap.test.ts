import { describe, it, expect } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { setStorageServiceForTesting, MemoryStorageService } from "@/services/storage-service";
import {
  loadCatalogProductStatus,
  loadSheetsProducts,
  loadStudioRailProducts,
} from "@/services/product-status-service";

// supabase/config.toml caps every PostgREST response at max_rows = 1000.
const MANY = 1005;

describe("product status past the 1,000-row cap", () => {
  it("keeps every product's latest draft, job and scene counts when the workspace has more than 1,000 drafts", async () => {
    setStorageServiceForTesting(new MemoryStorageService());
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    let sourceId = 1005006000000;
    const make = async (title: string) => {
      sourceId++;
      return (
        await ingestAliExpressProduct(op.client, {
          workspaceId,
          shopProfileId: shop.id,
          sourceUrl: `https://www.aliexpress.us/item/${sourceId}.html`,
          sourceProductId: String(sourceId),
          title,
          mainImages: [`https://ae01.alicdn.com/kf/${sourceId}.jpg`],
          variationImages: [],
          descriptionImages: [],
        })
      ).product;
    };

    const busy = await make("Busy product");
    const quiet = await make("Quiet product");

    const admin = adminClient();
    // The quiet product has one approved draft at version 1. The busy product has
    // 1,005 versions, so a workspace-wide "order by version desc" query fills its
    // 1,000 rows with the busy product and never reaches the quiet one.
    const insert = async (table: string, rows: Record<string, unknown>[]) => {
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await admin.from(table).insert(rows.slice(i, i + 500));
        if (error) throw new Error(`${table}: ${error.message}`);
      }
    };
    await insert("listing_drafts", [
      { workspace_id: workspaceId, product_id: quiet.id, version: 1, title: "Quiet v1", review_status: "approved" },
      ...Array.from({ length: MANY }, (_, i) => ({
        workspace_id: workspaceId,
        product_id: busy.id,
        version: i + 1,
        title: `Busy v${i + 1}`,
        review_status: "needs_review",
      })),
    ]);
    // Bulk inserts send one column list, so every row sets the same keys.
    // Same shape for jobs: the quiet product's only copy job is the oldest.
    const oldest = new Date(Date.now() - 86_400_000).toISOString();
    await insert("jobs", [
      { workspace_id: workspaceId, product_id: quiet.id, kind: "copywriting.create", status: "completed", created_at: oldest },
      ...Array.from({ length: MANY }, () => ({
        workspace_id: workspaceId,
        product_id: busy.id,
        kind: "copywriting.tweak",
        status: "completed",
        created_at: new Date().toISOString(),
      })),
    ]);
    await insert(
      "scene_variants",
      Array.from({ length: 3 }, (_, i) => ({
        workspace_id: workspaceId,
        product_id: quiet.id,
        provider: "openai-gpt-image",
        model_id: "test-model",
        r2_key: `scenes/quiet-${i}.jpg`,
        public_url: `https://r2.mock/quiet-${i}.jpg`,
        approved: i === 0,
      })),
    );

    // The old workspace-wide query really does lose the quiet product.
    const { data: capped } = await op.client
      .from("listing_drafts")
      .select("product_id, version")
      .eq("workspace_id", workspaceId)
      .order("version", { ascending: false });
    expect(capped).toHaveLength(1000);
    expect(capped?.some((d) => d.product_id === quiet.id)).toBe(false);

    const catalog = await loadCatalogProductStatus(op.client, workspaceId, shop.id);
    expect(catalog.get(quiet.id)?.latestDraft).toEqual({ version: 1, review_status: "approved" });
    expect(catalog.get(quiet.id)?.latestCopyJob?.kind).toBe("copywriting.create");
    expect(catalog.get(quiet.id)?.sceneCount).toBe(3);
    expect(catalog.get(busy.id)?.latestDraft?.version).toBe(MANY);

    const rail = await loadStudioRailProducts(op.client, workspaceId, shop.id);
    expect(rail.find((p) => p.id === quiet.id)?.latestDraft).toEqual({ version: 1, review_status: "approved" });
    expect(rail.find((p) => p.id === quiet.id)?.thumbnailImage).not.toBeNull();

    const sheets = await loadSheetsProducts(op.client, workspaceId);
    const quietRow = sheets.find((p) => p.id === quiet.id);
    expect(quietRow?.approvedDraft?.title).toBe("Quiet v1");
    expect(quietRow?.sheetEligible).toBe(true);
    expect(quietRow?.scenes).toHaveLength(3);
    expect(quietRow?.approvedScenesCount).toBe(1);
    const busyRow = sheets.find((p) => p.id === busy.id);
    expect(busyRow?.latestDraft?.version).toBe(MANY);
    expect(busyRow?.approvedDraft).toBeNull();
    expect(busyRow?.sheetEligible).toBe(false);
  }, 120_000);
});
