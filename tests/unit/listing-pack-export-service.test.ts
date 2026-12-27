import { describe, it, expect, vi } from "vitest";
import {
  buildListingExportData,
  fetchProductExportBundle,
  fetchBatchProductExportBundles,
} from "@/services/listing-pack-export-service";

describe("ListingPackExportService (Seam C)", () => {
  it("consolidates draft & approved scenes query logic via fetchProductExportBundle & fetchBatchProductExportBundles", async () => {
    const mockDrafts = [
      {
        id: "d-1",
        product_id: "prod-1",
        version: 1,
        title: "Draft V1",
        review_status: "needs_review",
      },
      {
        id: "d-2",
        product_id: "prod-1",
        version: 2,
        title: "Draft V2 Approved",
        review_status: "approved",
      },
      {
        id: "d-3",
        product_id: "prod-2",
        version: 1,
        title: "Draft Prod 2",
        review_status: "needs_review",
      },
    ];

    const mockScenes = [
      { id: "s-1", product_id: "prod-1", preset_key: "hero" },
      { id: "s-2", product_id: "prod-1", preset_key: "lifestyle" },
      { id: "s-3", product_id: "prod-2", preset_key: "flatlay" },
    ];

    const mockClient = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            in: vi.fn((_col: string, ids: string[]) => ({
              order: vi.fn(() =>
                Promise.resolve({
                  data: mockDrafts.filter((d) => ids.includes(d.product_id)),
                })
              ),
              then: (resolve: any) =>
                resolve({
                  data: mockScenes.filter((s) => ids.includes(s.product_id)),
                }),
            })),
          })),
        })),
      })),
    };

    const bundle1 = await fetchProductExportBundle(mockClient, "ws-1", "prod-1");
    // Should prefer approved draft V2 over V1
    expect(bundle1.draft?.title).toBe("Draft V2 Approved");
    expect(bundle1.sceneVariants).toHaveLength(2);

    const batchBundles = await fetchBatchProductExportBundles(mockClient, "ws-1", [
      "prod-1",
      "prod-2",
    ]);
    expect(batchBundles.get("prod-1")?.draft?.title).toBe("Draft V2 Approved");
    expect(batchBundles.get("prod-2")?.draft?.title).toBe("Draft Prod 2");
    expect(batchBundles.get("prod-2")?.sceneVariants).toHaveLength(1);
  });

  it("computes effective export price from custom override or shop markup, and leaves unparseable/blank blank", async () => {
    const products = [
      {
        id: "p1",
        item_number: 1,
        source_key: "k1",
        title: "Auto item",
        description_text: "desc",
        quotation_price: "$18.50",
        custom_listing_price: null,
        shop_profile: { shop_name: "ShopA", pricing_markup_multiplier: 2.5, pricing_rounding: "99" },
      },
      {
        id: "p2",
        item_number: 2,
        source_key: "k2",
        title: "Custom item",
        description_text: "desc",
        quotation_price: "$18.50",
        custom_listing_price: "55.00",
        shop_profile: { shop_name: "ShopA", pricing_markup_multiplier: 2.5, pricing_rounding: "99" },
      },
      {
        id: "p3",
        item_number: 3,
        source_key: "k3",
        title: "Range quote",
        description_text: "desc",
        quotation_price: "18-22",
        custom_listing_price: null,
        shop_profile: { shop_name: "ShopA", pricing_markup_multiplier: 2.5, pricing_rounding: "99" },
      },
      {
        id: "p4",
        item_number: 4,
        source_key: "k4",
        title: "No rule fallback",
        description_text: "desc",
        quotation_price: "18.50",
        custom_listing_price: null,
        shop_profile: { shop_name: "ShopB", pricing_markup_multiplier: null, pricing_rounding: "none" },
      },
    ];

    const mockClient = {
      from: vi.fn((table: string) => {
        if (table === "source_products") {
          return {
            select: () => ({
              eq: () => ({
                is: () => ({
                  in: () => ({
                    order: () => Promise.resolve({ data: products, error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "listing_drafts") {
          return {
            select: () => ({
              eq: () => ({
                in: () => ({
                  order: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "scene_variants") {
          return {
            select: () => ({
              eq: () => ({
                in: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    };

    const rows = await buildListingExportData(mockClient, "ws-1", ["p1", "p2", "p3", "p4"]);
    expect(rows.map((r) => [r.productId, r.price])).toEqual([
      ["p1", "46.99"],
      ["p2", "55.00"],
      ["p3", ""],
      ["p4", "18.50"],
    ]);
  });
});
