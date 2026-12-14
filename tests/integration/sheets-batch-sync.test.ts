import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { setStorageServiceForTesting, MemoryStorageService } from "@/services/storage-service";
import { syncBatchToGoogleSheets } from "@/services/google-sheets-sync-service";

describe("batch Google Sheets sync", () => {
  beforeEach(() => setStorageServiceForTesting(new MemoryStorageService()));
  afterEach(() => setStorageServiceForTesting(null));

  async function setup() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const shop = await createShopProfile(op.client, workspaceId, {
      shop_name: "Batch Sync Shop",
      google_sheets_webhook_url: "https://script.google.com/macros/s/AKfycb_batch_test/exec",
    });

    let sourceId = 1005007000000 + Math.floor(Math.random() * 1_000_000) * 10;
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
    const insertDrafts = async (rows: Array<Record<string, unknown>>) => {
      const { error } = await adminClient()
        .from("listing_drafts")
        .insert(rows.map((r) => ({ workspace_id: workspaceId, ...r })) as never);
      if (error) throw new Error(error.message);
    };
    const lastSyncedAt = async (id: string) => {
      const { data } = await op.client.from("source_products").select("last_synced_at").eq("id", id).single();
      return data?.last_synced_at ?? null;
    };
    return { op, workspaceId, shop, make, insertDrafts, lastSyncedAt };
  }

  it("sends the approved draft even when a newer unapproved draft exists", async () => {
    const { op, workspaceId, shop, make, insertDrafts } = await setup();
    const approved = await make("Has approved draft");
    const plain = await make("Only unapproved drafts");

    await insertDrafts([
      { product_id: approved.id, version: 1, title: "Approved v1", review_status: "approved" },
      { product_id: approved.id, version: 2, title: "Newer v2", review_status: "needs_review" },
      { product_id: plain.id, version: 1, title: "Plain v1", review_status: "needs_review" },
      { product_id: plain.id, version: 2, title: "Plain v2", review_status: "needs_review" },
    ]);

    const webhookFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const res = await syncBatchToGoogleSheets(op.client, workspaceId, {
      shopProfileId: shop.id,
      webhookFetch: webhookFetch as unknown as typeof fetch,
    });

    expect(res.syncedIds).toEqual([approved.id]);
    const body = JSON.parse(webhookFetch.mock.calls[0][1].body);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].title).toBe("Has approved draft");
    expect(body.items[0].etsy_title).toBe("Approved v1");
  }, 60_000);

  it("skips products with no approved draft and does not set their last_synced_at", async () => {
    const { op, workspaceId, shop, make, insertDrafts, lastSyncedAt } = await setup();
    const approved = await make("Approved listing");
    const unapproved = await make("Needs review listing");
    const empty = await make("No draft at all");

    await insertDrafts([
      { product_id: approved.id, version: 1, title: "Approved title", review_status: "approved" },
      { product_id: unapproved.id, version: 1, title: "Waiting title", review_status: "needs_review" },
    ]);

    const webhookFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const res = await syncBatchToGoogleSheets(op.client, workspaceId, {
      shopProfileId: shop.id,
      webhookFetch: webhookFetch as unknown as typeof fetch,
    });

    expect(res.count).toBe(1);
    expect(res.syncedIds).toEqual([approved.id]);
    expect(res.skipped.map((s) => s.id).sort()).toEqual([unapproved.id, empty.id].sort());
    expect(res.skipped.every((s) => s.reason === "not_approved")).toBe(true);

    const body = JSON.parse(webhookFetch.mock.calls[0][1].body);
    expect(body.items.map((r: { etsy_title: string }) => r.etsy_title)).toEqual(["Approved title"]);

    expect(await lastSyncedAt(approved.id)).toBeTruthy();
    expect(await lastSyncedAt(unapproved.id)).toBeNull();
    expect(await lastSyncedAt(empty.id)).toBeNull();
  }, 60_000);

  it("posts nothing when no product is approved", async () => {
    const { op, workspaceId, shop, make, insertDrafts, lastSyncedAt } = await setup();
    const a = await make("Draft only");
    const b = await make("Nothing yet");
    await insertDrafts([{ product_id: a.id, version: 1, title: "Draft title", review_status: "needs_review" }]);

    const webhookFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const res = await syncBatchToGoogleSheets(op.client, workspaceId, {
      shopProfileId: shop.id,
      webhookFetch: webhookFetch as unknown as typeof fetch,
    });

    expect(webhookFetch).not.toHaveBeenCalled();
    expect(res.count).toBe(0);
    expect(res.skipped).toHaveLength(2);
    expect(await lastSyncedAt(a.id)).toBeNull();
    expect(await lastSyncedAt(b.id)).toBeNull();
  }, 60_000);
});
