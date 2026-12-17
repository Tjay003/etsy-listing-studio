import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createOperator } from "../helpers/operators";
import { createBaseJpeg } from "../helpers/synthetic-images";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import {
  ingestAliExpressProduct,
  ingestManualProduct,
  listSourceProducts,
  softDeleteProduct,
} from "@/services/ingest-service";
import { cloneProductsToShop } from "@/services/cross-shop-clone-service";
import {
  formatAlsoInBadge,
  loadCatalogSiblingShops,
} from "@/services/product-lineage-service";
import {
  MemoryStorageService,
  setStorageServiceForTesting,
} from "@/services/storage-service";

describe("Catalog sibling-shop badges (local Supabase)", () => {
  let storage: MemoryStorageService;

  beforeEach(() => {
    storage = new MemoryStorageService();
    setStorageServiceForTesting(storage);
  });

  afterEach(() => {
    setStorageServiceForTesting(null);
  });

  async function setupWorkspace() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const shopA = await createShopProfile(op.client, workspaceId, {
      shop_name: "Atelier North",
    });
    const shopB = await createShopProfile(op.client, workspaceId, {
      shop_name: "Lumen Brass",
    });
    const shopC = await createShopProfile(op.client, workspaceId, {
      shop_name: "Vesper Home",
    });
    return { op, workspaceId, shopA, shopB, shopC };
  }

  it("resolves cloned manual products, same-URL harvests, Trash exclusion, and cross-Workspace isolation", async () => {
    const ws1 = await setupWorkspace();
    const ws2 = await setupWorkspace();

    // 1. Cloned manual product across A -> B -> C (product_group_id lineage)
    const manualA = await ingestManualProduct(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      shopProfileId: ws1.shopA.id,
      title: "Hand-Forged Brass Hook",
      files: [
        {
          filename: "hook.jpg",
          buffer: await createBaseJpeg(),
          contentType: "image/jpeg",
        },
      ],
    });

    const cloneAB = await cloneProductsToShop(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      sourceProductIds: [manualA.product.id],
      targetShopProfileId: ws1.shopB.id,
      storage,
    });
    const cloneBC = await cloneProductsToShop(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      sourceProductIds: [cloneAB.copied[0].targetProductId],
      targetShopProfileId: ws1.shopC.id,
      storage,
    });

    // 2. Independently harvested same AliExpress URL in Shop A, Shop B, and Workspace 2
    const sharedUrl = "https://www.aliexpress.us/item/10050088887777.html";
    const aliA = await ingestAliExpressProduct(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      shopProfileId: ws1.shopA.id,
      sourceUrl: sharedUrl,
      sourceProductId: "10050088887777",
      title: "Ceramic Pour-Over Dripper",
      mainImages: ["https://ae01.alicdn.com/kf/dripper.jpg"],
    });
    await ingestAliExpressProduct(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      shopProfileId: ws1.shopB.id,
      sourceUrl: sharedUrl,
      sourceProductId: "10050088887777",
      title: "Ceramic Pour-Over Dripper",
      mainImages: ["https://ae01.alicdn.com/kf/dripper.jpg"],
    });

    // Workspace 2 harvests the exact same URL -> must remain isolated
    const ws2Ali = await ingestAliExpressProduct(ws2.op.client, {
      workspaceId: ws2.workspaceId,
      shopProfileId: ws2.shopA.id,
      sourceUrl: sharedUrl,
      sourceProductId: "10050088887777",
      title: "Ceramic Pour-Over Dripper",
      mainImages: ["https://ae01.alicdn.com/kf/dripper.jpg"],
    });

    const shopAProducts = await listSourceProducts(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      shopProfileId: ws1.shopA.id,
      includeAllStatuses: true,
      summaryOnly: true,
    });

    // Active siblings across Shop B & Shop C
    const siblingsInitial = await loadCatalogSiblingShops(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      activeShopProfileId: ws1.shopA.id,
      products: shopAProducts,
    });

    expect(siblingsInitial[manualA.product.id]).toEqual([
      "Lumen Brass",
      "Vesper Home",
    ]);
    expect(formatAlsoInBadge(siblingsInitial[manualA.product.id])).toEqual({
      label: "Also in: Lumen Brass +1",
      title: "Also in: Lumen Brass, Vesper Home",
    });
    expect(siblingsInitial[aliA.product.id]).toEqual(["Lumen Brass"]);
    expect(formatAlsoInBadge(siblingsInitial[aliA.product.id])).toEqual({
      label: "Also in: Lumen Brass",
      title: "Also in: Lumen Brass",
    });

    // 3. Trash Shop B's clone -> Shop A only sees Vesper Home
    await softDeleteProduct(
      ws1.op.client,
      ws1.workspaceId,
      cloneAB.copied[0].targetProductId,
      true
    );
    // Trash Shop C's clone too -> manualA has no active siblings left
    await softDeleteProduct(
      ws1.op.client,
      ws1.workspaceId,
      cloneBC.copied[0].targetProductId,
      true
    );

    const siblingsAfterTrash = await loadCatalogSiblingShops(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      activeShopProfileId: ws1.shopA.id,
      products: shopAProducts,
      shopProfiles: [ws1.shopA, ws1.shopB, ws1.shopC],
    });

    expect(siblingsAfterTrash[manualA.product.id]).toBeUndefined();
    expect(siblingsAfterTrash[aliA.product.id]).toEqual(["Lumen Brass"]);

    // Restore Shop B's clone -> Lumen Brass returns
    await softDeleteProduct(
      ws1.op.client,
      ws1.workspaceId,
      cloneAB.copied[0].targetProductId,
      false
    );
    const siblingsAfterRestore = await loadCatalogSiblingShops(ws1.op.client, {
      workspaceId: ws1.workspaceId,
      activeShopProfileId: ws1.shopA.id,
      products: shopAProducts,
      shopProfiles: [ws1.shopA, ws1.shopB, ws1.shopC],
    });
    expect(siblingsAfterRestore[manualA.product.id]).toEqual(["Lumen Brass"]);

    // 4. Cross-Workspace isolation: Workspace 2 sees zero siblings from Workspace 1
    const ws2Siblings = await loadCatalogSiblingShops(ws2.op.client, {
      workspaceId: ws2.workspaceId,
      activeShopProfileId: ws2.shopA.id,
      products: [ws2Ali.product],
    });
    expect(ws2Siblings).toEqual({});
  });
});
