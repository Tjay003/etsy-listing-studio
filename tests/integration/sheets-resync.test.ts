import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { setStorageServiceForTesting, MemoryStorageService } from "@/services/storage-service";
import { PATCH as patchProductRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/route";
import { PATCH as patchDraftRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/drafts/[draftId]/route";
import { POST as approveDraftRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/drafts/[draftId]/approve/route";
import { POST as sheetsSyncRoute } from "@/app/api/workspaces/[workspaceId]/export/sheets/route";

describe("Sheets re-sync on re-approve and price change", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => setStorageServiceForTesting(new MemoryStorageService()));
  afterEach(() => {
    setStorageServiceForTesting(null);
    vi.restoreAllMocks();
  });

  async function fixture(opts: { synced: boolean; approved: boolean }) {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const shop = await createShopProfile(op.client, workspaceId, {
      shop_name: "Resync Shop",
      google_sheets_webhook_url: "https://script.google.com/macros/s/AKfycb_resync_test/exec",
    });
    const { product } = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      title: "Handmade Ceramic Espresso Cup",
      supplierPrice: "4.50",
      sourceUrl: "https://www.aliexpress.com/item/10050099887766.html",
      mainImages: ["https://ae01.alicdn.com/kf/resync.jpg"],
    });
    const { data: draft, error } = await op.client
      .from("listing_drafts")
      .insert({
        workspace_id: workspaceId,
        product_id: product.id,
        version: 1,
        title: "Rustic Ceramic Espresso Cup, Hand Thrown Stoneware",
        category: "Home & Living > Drinkware > Espresso Cups",
        description: "Small batch hand-thrown stoneware cup with a speckled oatmeal glaze.",
        tags: ["espresso cup", "stoneware mug"],
        review_status: opts.approved ? "approved" : "needs_review",
      })
      .select()
      .single();
    if (error || !draft) throw new Error(error?.message ?? "draft insert failed");
    await op.client
      .from("source_products")
      .update({ quotation_price: "28.00", last_synced_at: opts.synced ? new Date().toISOString() : null })
      .eq("id", product.id);

    const token = (await op.client.auth.getSession()).data.session?.access_token;
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const productParams = { params: Promise.resolve({ workspaceId, productId: product.id }) };
    const draftParams = { params: Promise.resolve({ workspaceId, productId: product.id, draftId: draft.id }) };
    const base = `http://localhost/api/workspaces/${workspaceId}/products/${product.id}`;

    const patchPrice = async (price: string) => {
      const res = await patchProductRoute(
        new Request(base, { method: "PATCH", headers, body: JSON.stringify({ quotation_price: price }) }),
        productParams
      );
      expect(res.status).toBe(200);
      return res.json();
    };
    const approve = async () => {
      const res = await approveDraftRoute(
        new Request(`${base}/drafts/${draft.id}/approve`, { method: "POST", headers, body: "{}" }),
        draftParams
      );
      expect(res.status).toBe(200);
      return res.json();
    };
    const editTitle = async (title: string) => {
      const res = await patchDraftRoute(
        new Request(`${base}/drafts/${draft.id}`, { method: "PATCH", headers, body: JSON.stringify({ title }) }),
        draftParams
      );
      expect(res.status).toBe(200);
      return res.json();
    };
    const lastSyncedAt = async () => {
      const { data } = await op.client.from("source_products").select("last_synced_at").eq("id", product.id).single();
      return data?.last_synced_at ?? null;
    };
    const syncRow = async () =>
      sheetsSyncRoute(
        new Request(`http://localhost/api/workspaces/${workspaceId}/export/sheets`, {
          method: "POST",
          headers,
          body: JSON.stringify({ productId: product.id }),
        }),
        { params: Promise.resolve({ workspaceId }) }
      );
    return { patchPrice, approve, editTitle, lastSyncedAt, syncRow };
  }

  function mockWebhook() {
    const bodies: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("script.google.com")) {
        bodies.push(JSON.parse(init?.body as string));
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input, init);
    });
    return bodies;
  }

  it("marks a synced, approved row stale when its price changes, and not when the price is the same", async () => {
    const f = await fixture({ synced: true, approved: true });

    const changed = await f.patchPrice("32.00");
    expect(changed.sheetResync).toBe(true);
    expect(await f.lastSyncedAt()).toBeNull();

    // The client's background re-sync then sends the new price.
    const bodies = mockWebhook();
    const res = await f.syncRow();
    expect(res.status).toBe(200);
    expect(bodies[0].items[0].quotation_price).toBe("32.00");
    expect(await f.lastSyncedAt()).toBeTruthy();

    const same = await f.patchPrice("32.00");
    expect(same.sheetResync).toBe(false);
    expect(await f.lastSyncedAt()).toBeTruthy();
  }, 60_000);

  it("does not re-sync a product that was never synced", async () => {
    const f = await fixture({ synced: false, approved: true });
    expect((await f.patchPrice("40.00")).sheetResync).toBe(false);
    expect((await f.approve()).sheetResync).toBe(false);
  }, 60_000);

  it("does not re-sync on a price change when the copy is not approved", async () => {
    const f = await fixture({ synced: true, approved: false });
    expect((await f.patchPrice("40.00")).sheetResync).toBe(false);
    expect(await f.lastSyncedAt()).toBeTruthy();
  }, 60_000);

  it("leaves the sheet alone on a draft edit and re-syncs on re-approve", async () => {
    const f = await fixture({ synced: true, approved: true });
    const before = await f.lastSyncedAt();

    const edited = await f.editTitle("Rustic Ceramic Espresso Cup, Speckled Stoneware Gift");
    expect(edited.draft.review_status).toBe("needs_review");
    expect(await f.lastSyncedAt()).toBe(before);

    const approved = await f.approve();
    expect(approved.ok).toBe(true);
    expect(approved.sheetResync).toBe(true);
    expect(await f.lastSyncedAt()).toBeNull();
  }, 60_000);
});
