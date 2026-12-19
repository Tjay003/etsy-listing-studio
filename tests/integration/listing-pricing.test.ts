import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import {
  createShopProfile,
  getShopProfile,
  updateShopProfile,
} from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { cloneProductsToShop } from "@/services/cross-shop-clone-service";
import { buildListingExportData } from "@/services/listing-pack-export-service";
import {
  MemoryStorageService,
  setStorageServiceForTesting,
} from "@/services/storage-service";
import { PATCH as patchProductRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/route";

describe("Automated markup pricing & custom override (local Supabase)", () => {
  beforeEach(() => {
    setStorageServiceForTesting(new MemoryStorageService());
  });

  afterEach(() => {
    setStorageServiceForTesting(null);
  });

  it("persists shop pricing rules, enforces RLS, handles PATCH override & sheetResync, exports resolved prices, and resets custom_listing_price on clone", async () => {
    const opA = await createOperator();
    const opB = await createOperator();
    const { workspaceId } = await ensureWorkspace(opA.client);
    await ensureWorkspace(opB.client);

    const shopA = await createShopProfile(opA.client, workspaceId, {
      shop_name: "Pricing Shop A",
      pricing_markup_multiplier: 2.5,
      pricing_rounding: "99",
    });
    const shopB = await createShopProfile(opA.client, workspaceId, {
      shop_name: "Pricing Shop B",
      pricing_markup_multiplier: 3,
      pricing_rounding: "95",
    });

    const loadedShopA = await getShopProfile(opA.client, workspaceId, shopA.id);
    expect(Number(loadedShopA.pricing_markup_multiplier)).toBe(2.5);
    expect(loadedShopA.pricing_rounding).toBe("99");

    // RLS isolation: opB cannot read or mutate opA's shop_profile
    const { data: foreignShop } = await opB.client
      .from("shop_profiles")
      .select("id")
      .eq("id", shopA.id)
      .maybeSingle();
    expect(foreignShop).toBeNull();

    await expect(
      updateShopProfile(opB.client, workspaceId, shopA.id, {
        pricing_markup_multiplier: 5,
      })
    ).rejects.toThrow();

    // Ingest product with quote + approved draft + synced timestamp
    const { product } = await ingestAliExpressProduct(opA.client, {
      workspaceId,
      shopProfileId: shopA.id,
      sourceUrl: "https://www.aliexpress.com/item/10050077778888.html",
      sourceProductId: "10050077778888",
      title: "Brass Hook Set",
      supplierPrice: "4.00",
      quotationPrice: "$18.50",
      mainImages: ["https://ae01.alicdn.com/kf/hook1.jpg"],
    });

    await opA.client.from("listing_drafts").insert({
      workspace_id: workspaceId,
      product_id: product.id,
      version: 1,
      title: "Minimalist Brass Wall Hooks",
      category: "Home & Living",
      description: "Solid brass hooks",
      tags: ["brass hooks"],
      review_status: "approved",
    });

    await opA.client
      .from("source_products")
      .update({ last_synced_at: new Date().toISOString() })
      .eq("id", product.id);

    // Auto price in export before custom override: 18.50 * 2.5 = 46.25 -> 46.99
    const autoExport = await buildListingExportData(opA.client, workspaceId, [product.id]);
    expect(autoExport[0]?.price).toBe("46.99");

    // PATCH custom_listing_price triggers sheetResync
    const tokenA = (await opA.client.auth.getSession()).data.session?.access_token;
    const patchRes = await patchProductRoute(
      new Request(`http://localhost/api/workspaces/${workspaceId}/products/${product.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ custom_listing_price: "59.00" }),
      }),
      { params: Promise.resolve({ workspaceId, productId: product.id }) }
    );
    expect(patchRes.status).toBe(200);
    const patchBody = await patchRes.json();
    expect(patchBody.product.custom_listing_price).toBe("59.00");
    expect(patchBody.sheetResync).toBe(true);

    // Export now uses custom override
    const customExport = await buildListingExportData(opA.client, workspaceId, [product.id]);
    expect(customExport[0]?.price).toBe("59.00");

    // RLS isolation on source_products: opB cannot read or update custom_listing_price
    const { data: foreignProd } = await opB.client
      .from("source_products")
      .select("id")
      .eq("id", product.id)
      .maybeSingle();
    expect(foreignProd).toBeNull();

    // Clone to Shop B: preserves quotation_price, clears custom_listing_price to null
    const cloned = await cloneProductsToShop(opA.client, {
      workspaceId,
      sourceProductIds: [product.id],
      targetShopProfileId: shopB.id,
      storage: new MemoryStorageService(),
    });
    expect(cloned.copied).toHaveLength(1);
    const clonedId = cloned.copied[0].targetProductId;

    const { data: clonedRow } = await opA.client
      .from("source_products")
      .select("quotation_price, custom_listing_price")
      .eq("id", clonedId)
      .single();
    expect(clonedRow?.quotation_price).toBe("$18.50");
    expect(clonedRow?.custom_listing_price).toBeNull();

    // Export for Shop B uses Shop B's 3x (.95) rule: 18.50 * 3 = 55.50 -> 55.95
    const shopBExport = await buildListingExportData(opA.client, workspaceId, [clonedId]);
    expect(shopBExport[0]?.price).toBe("55.95");

    // Shop owner updates pricing_markup_multiplier and pricing_rounding, and <= 0 multiplier is rejected
    const updatedShopA = await updateShopProfile(opA.client, workspaceId, shopA.id, {
      pricing_markup_multiplier: 3.25,
      pricing_rounding: "whole",
    });
    expect(Number(updatedShopA.pricing_markup_multiplier)).toBe(3.25);
    expect(updatedShopA.pricing_rounding).toBe("whole");

    await expect(
      updateShopProfile(opA.client, workspaceId, shopA.id, {
        pricing_markup_multiplier: 0,
      })
    ).rejects.toThrow();

    await expect(
      updateShopProfile(opA.client, workspaceId, shopA.id, {
        pricing_markup_multiplier: -1.5,
      })
    ).rejects.toThrow();

    // PATCH status: "published" toggle + revert on source_products
    const publishRes = await patchProductRoute(
      new Request(`http://localhost/api/workspaces/${workspaceId}/products/${product.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ status: "published" }),
      }),
      { params: Promise.resolve({ workspaceId, productId: product.id }) }
    );
    expect(publishRes.status).toBe(200);
    expect((await publishRes.json()).product.status).toBe("published");

    const revertRes = await patchProductRoute(
      new Request(`http://localhost/api/workspaces/${workspaceId}/products/${product.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ status: "approved" }),
      }),
      { params: Promise.resolve({ workspaceId, productId: product.id }) }
    );
    expect(revertRes.status).toBe(200);
    expect((await revertRes.json()).product.status).toBe("approved");

    // PATCH rejects invalid custom_listing_price (formula injection & non-string) with 400
    for (const invalidPrice of ["=SUM(A1)", { amount: 10 }]) {
      const badRes = await patchProductRoute(
        new Request(`http://localhost/api/workspaces/${workspaceId}/products/${product.id}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
          },
          body: JSON.stringify({ custom_listing_price: invalidPrice }),
        }),
        { params: Promise.resolve({ workspaceId, productId: product.id }) }
      );
      expect(badRes.status).toBe(400);
    }
  });
});
