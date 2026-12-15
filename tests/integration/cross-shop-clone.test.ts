import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adminClient, createOperator } from "../helpers/operators";
import { createBaseJpeg, createBasePng } from "../helpers/synthetic-images";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import {
  ingestAliExpressProduct,
  ingestManualProduct,
  softDeleteProduct,
  updateProduct,
} from "@/services/ingest-service";
import { cloneProductsToShop } from "@/services/cross-shop-clone-service";
import {
  MemoryStorageService,
  setStorageServiceForTesting,
} from "@/services/storage-service";
import { POST } from "@/app/api/workspaces/[workspaceId]/products/clone/route";

describe("Cross-shop clone service & API (local Supabase)", () => {
  const admin = adminClient();
  let storage: MemoryStorageService;

  beforeEach(() => {
    storage = new MemoryStorageService();
    setStorageServiceForTesting(storage);
  });

  afterEach(() => {
    setStorageServiceForTesting(null);
  });

  async function setupWorkspaceWithShops() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const shopA = await createShopProfile(op.client, workspaceId, { shop_name: "Shop A" });
    const shopB = await createShopProfile(op.client, workspaceId, { shop_name: "Shop B" });
    const shopC = await createShopProfile(op.client, workspaceId, { shop_name: "Shop C" });
    const { data } = await op.client.auth.getSession();
    return {
      op,
      workspaceId,
      shopA,
      shopB,
      shopC,
      token: data.session!.access_token,
    };
  }

  it("clones across 3 shops (A -> B -> C), assigns atomic item numbers, remaps refs, and skips trashed duplicates", async () => {
    const f = await setupWorkspaceWithShops();

    const { product: prodA } = await ingestAliExpressProduct(f.op.client, {
      workspaceId: f.workspaceId,
      shopProfileId: f.shopA.id,
      sourceUrl: "https://www.aliexpress.us/item/10050099990001.html",
      sourceProductId: "10050099990001",
      title: "Brass Desk Lamp",
      supplierPrice: "$12.00",
      quotationPrice: "$58.00",
      specs: { Finish: "Brushed Brass" },
      descriptionText: "Warm desk lamp",
      mainImages: [
        "https://ae01.alicdn.com/kf/lamp1.jpg",
        "https://ae01.alicdn.com/kf/lamp2.jpg",
      ],
      notes: "Check plug type",
    });

    const { data: srcImgs } = await f.op.client
      .from("product_images")
      .select("id, sort_index")
      .eq("product_id", prodA.id)
      .order("sort_index");

    await updateProduct(f.op.client, f.workspaceId, prodA.id, {
      status: "approved",
      reference_image_id: srcImgs![1].id,
      sizing_image_ids: [srcImgs![0].id],
    });

    // POST route: Shop A -> Shop B
    const resAB = await POST(
      new Request(`http://localhost/api/workspaces/${f.workspaceId}/products/clone`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${f.token}`,
        },
        body: JSON.stringify({
          sourceProductIds: [prodA.id],
          targetShopProfileId: f.shopB.id,
        }),
      }),
      { params: Promise.resolve({ workspaceId: f.workspaceId }) }
    );

    expect(resAB.status).toBe(200);
    const bodyAB = await resAB.json();
    expect(bodyAB.copiedCount).toBe(1);
    expect(bodyAB.copied[0].itemNumber).toBe(1);

    const cloneBId = bodyAB.copied[0].targetProductId as string;
    const { data: cloneB } = await f.op.client
      .from("source_products")
      .select("*")
      .eq("id", cloneBId)
      .single();

    expect(cloneB?.status).toBe("draft");
    expect(cloneB?.edited_photos_ready).toBe(false);
    expect(cloneB?.last_synced_at).toBeNull();
    expect(cloneB?.cloned_from_product_id).toBe(prodA.id);
    expect(cloneB?.product_group_id).toBeTruthy();

    const { data: cloneBImgs } = await f.op.client
      .from("product_images")
      .select("id, sort_index")
      .eq("product_id", cloneBId)
      .order("sort_index");

    expect(cloneB?.reference_image_id).toBe(cloneBImgs![1].id);
    expect(cloneB?.sizing_image_ids).toEqual([cloneBImgs![0].id]);

    // Shop B -> Shop C
    const resBC = await cloneProductsToShop(f.op.client, {
      workspaceId: f.workspaceId,
      sourceProductIds: [cloneBId],
      targetShopProfileId: f.shopC.id,
      storage,
    });
    expect(resBC.copiedCount).toBe(1);
    expect(resBC.copied[0].productGroupId).toBe(cloneB?.product_group_id);

    // Trash Shop B's clone, then re-clone A -> B: should report skipped inTrash
    await softDeleteProduct(f.op.client, f.workspaceId, cloneBId, true);
    const resSkipped = await cloneProductsToShop(f.op.client, {
      workspaceId: f.workspaceId,
      sourceProductIds: [prodA.id],
      targetShopProfileId: f.shopB.id,
      storage,
    });
    expect(resSkipped.copiedCount).toBe(0);
    expect(resSkipped.skippedInTrashCount).toBe(1);
    expect(resSkipped.skipped[0]).toMatchObject({
      sourceProductId: prodA.id,
      targetProductId: cloneBId,
      reason: "in_trash",
      inTrash: true,
    });
  });

  it("duplicates manual R2 photos into target product prefix and enforces RLS workspace isolation", async () => {
    const a = await setupWorkspaceWithShops();
    const b = await setupWorkspaceWithShops();

    const manual = await ingestManualProduct(a.op.client, {
      workspaceId: a.workspaceId,
      shopProfileId: a.shopA.id,
      title: "Handcrafted Tray",
      files: [
        { filename: "tray1.jpg", buffer: await createBaseJpeg(), contentType: "image/jpeg" },
        { filename: "tray2.png", buffer: await createBasePng(), contentType: "image/png" },
      ],
      referenceIndex: 1,
      sizingIndices: [0],
    });

    const res = await cloneProductsToShop(a.op.client, {
      workspaceId: a.workspaceId,
      sourceProductIds: [manual.product.id],
      targetShopProfileId: a.shopB.id,
      storage,
    });

    expect(res.copiedCount).toBe(1);
    const cloneId = res.copied[0].targetProductId;
    const { data: cloneImgs } = await admin
      .from("product_images")
      .select("r2_key")
      .eq("product_id", cloneId)
      .order("sort_index");

    expect(cloneImgs).toHaveLength(2);
    expect(cloneImgs![0].r2_key).toContain(
      `workspaces/${a.workspaceId}/products/${cloneId}/raw/`
    );
    expect(await storage.stat(cloneImgs![0].r2_key!)).not.toBeNull();

    // Operator B cannot clone into or from Operator A's workspace
    const crossRes = await POST(
      new Request(`http://localhost/api/workspaces/${a.workspaceId}/products/clone`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${b.token}`,
        },
        body: JSON.stringify({
          sourceProductIds: [manual.product.id],
          targetShopProfileId: a.shopB.id,
        }),
      }),
      { params: Promise.resolve({ workspaceId: a.workspaceId }) }
    );
    expect(crossRes.status).toBe(403);
  });
});
