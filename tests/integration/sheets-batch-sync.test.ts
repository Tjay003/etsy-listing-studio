import { describe, it, expect, vi } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { setStorageServiceForTesting, MemoryStorageService } from "@/services/storage-service";
import { syncBatchToGoogleSheets } from "@/services/google-sheets-sync-service";

describe("batch Google Sheets sync", () => {
  it("sends the approved draft even when a newer unapproved draft exists", async () => {
    setStorageServiceForTesting(new MemoryStorageService());
    try {
      const op = await createOperator();
      const { workspaceId } = await ensureWorkspace(op.client);
      const shop = await createShopProfile(op.client, workspaceId, {
        shop_name: "Batch Sync Shop",
        google_sheets_webhook_url: "https://script.google.com/macros/s/AKfycb_batch_test/exec",
      });

      let sourceId = 1005007000000;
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
      const approved = await make("Has approved draft");
      const plain = await make("Only unapproved drafts");

      const { error } = await adminClient()
        .from("listing_drafts")
        .insert([
          { workspace_id: workspaceId, product_id: approved.id, version: 1, title: "Approved v1", review_status: "approved" },
          { workspace_id: workspaceId, product_id: approved.id, version: 2, title: "Newer v2", review_status: "needs_review" },
          { workspace_id: workspaceId, product_id: plain.id, version: 1, title: "Plain v1", review_status: "needs_review" },
          { workspace_id: workspaceId, product_id: plain.id, version: 2, title: "Plain v2", review_status: "needs_review" },
        ]);
      if (error) throw new Error(error.message);

      const webhookFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      const res = await syncBatchToGoogleSheets(op.client, workspaceId, {
        shopProfileId: shop.id,
        webhookFetch: webhookFetch as unknown as typeof fetch,
      });

      expect(res.syncedIds.sort()).toEqual([approved.id, plain.id].sort());
      const body = JSON.parse(webhookFetch.mock.calls[0][1].body);
      const titleFor = (sourceTitle: string) =>
        body.items.find((r: { title: string }) => r.title === sourceTitle)?.etsy_title;
      expect(titleFor("Has approved draft")).toBe("Approved v1");
      expect(titleFor("Only unapproved drafts")).toBe("Plain v2");
    } finally {
      setStorageServiceForTesting(null);
    }
  }, 60_000);
});
