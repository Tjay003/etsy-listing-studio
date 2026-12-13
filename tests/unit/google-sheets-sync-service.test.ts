import { describe, it, expect, vi } from "vitest";
import {
  build13ColumnPayload,
  testWebhookConnection,
  syncProductToGoogleSheets,
  syncBatchToGoogleSheets,
} from "@/services/google-sheets-sync-service";

describe("GoogleSheetsSyncService (Seam B)", () => {
  const mockShopProfile = {
    id: "shop-1",
    workspace_id: "ws-1",
    shop_name: "CozyCaseStudio",
    google_sheets_webhook_url: "https://script.google.com/macros/s/AKfycbx_test/exec",
    next_item_number: 43,
  };

  const mockProduct = {
    id: "prod-1",
    workspace_id: "ws-1",
    shop_profile_id: "shop-1",
    item_number: 42,
    source_key: "marble-swirl-case",
    source_url: "https://www.aliexpress.com/item/1005006213.html",
    title: "Supplier Marble Swirl Phone Case",
    supplier_price: "3.12",
    quotation_price: "24.00",
    description_text: "Supplier description text",
    status: "approved" as const,
    edited_photos_ready: false,
    last_synced_at: null,
  };

  const mockDraft = {
    id: "draft-1",
    product_id: "prod-1",
    workspace_id: "ws-1",
    version: 1,
    title: "Marble Swirl MagSafe Case for iPhone 15, Lavender Cream Aesthetic",
    category: "Electronics & Accessories > Phone Cases",
    description: "A glossy marble-swirl case in lavender and cream with tactile buttons.",
    tags: ["marble phone case", "iphone 15 case", "magsafe cover", "aesthetic case"],
    review_status: "approved" as const,
  };

  const mockScenes = [
    {
      id: "scene-1",
      product_id: "prod-1",
      workspace_id: "ws-1",
      approved: true,
      r2_key: "workspaces/ws-1/products/prod-1/scenes/scene-1.jpg",
      public_url: "https://r2.mock/scene-1.jpg",
    },
  ];

  describe("build13ColumnPayload", () => {
    it("constructs exact 13-column record with proper multi-shop tab routing", () => {
      const payload = build13ColumnPayload({
        product: mockProduct,
        shopProfile: mockShopProfile,
        draft: mockDraft,
        scenes: mockScenes,
      });

      // 1. ID
      expect(payload.id).toBe("#042");
      expect(payload.item_number).toBe("#042");
      expect(payload.item_numeric).toBe(42);

      // 2. Title
      expect(payload.title).toBe("Supplier Marble Swirl Phone Case");

      // 3. Link
      expect(payload.link).toBe("https://www.aliexpress.com/item/1005006213.html");

      // 4. Edited Photo Ready? (auto-checked because scene-1 is approved)
      expect(payload.edited_photo_ready).toBe(true);

      // 5. Status
      expect(payload.status).toBe("Approved");

      // 6. Category
      expect(payload.category).toBe("Electronics & Accessories > Phone Cases");

      // 7. Etsy Title
      expect(payload.etsy_title).toBe(
        "Marble Swirl MagSafe Case for iPhone 15, Lavender Cream Aesthetic"
      );

      // 8. Description
      expect(payload.description).toBe(
        "A glossy marble-swirl case in lavender and cream with tactile buttons."
      );

      // 9. Tags (comma separated)
      expect(payload.tags).toBe(
        "marble phone case, iphone 15 case, magsafe cover, aesthetic case"
      );
      expect(payload.tags_array).toEqual([
        "marble phone case",
        "iphone 15 case",
        "magsafe cover",
        "aesthetic case",
      ]);

      // 10. Aliexpress Price
      expect(payload.aliexpress_price).toBe("3.12");

      // 11. Quotation Price
      expect(payload.quotation_price).toBe("24.00");

      // 12. Folder Name
      expect(payload.folder_name).toBe("marble-swirl-case");

      // 13. Last Synced
      expect(payload.last_synced).toBeTruthy();

      // Multi-Shop routing
      expect(payload.shop_name).toBe("CozyCaseStudio");
      expect(payload.sheet_name).toBe("CozyCaseStudio");
      expect(payload.target_sheet).toBe("CozyCaseStudio");
    });

    it("maps published and draft statuses correctly", () => {
      const draftPayload = build13ColumnPayload({
        product: { ...mockProduct, status: "draft" },
        shopProfile: mockShopProfile,
        draft: { ...mockDraft, review_status: "needs_review" },
        scenes: [],
      });
      expect(draftPayload.status).toBe("Draft");
      expect(draftPayload.edited_photo_ready).toBe(false);

      const pubPayload = build13ColumnPayload({
        product: { ...mockProduct, status: "published" },
        shopProfile: mockShopProfile,
        draft: mockDraft,
        scenes: [],
      });
      expect(pubPayload.status).toBe("Published");
    });
  });

  describe("testWebhookConnection", () => {
    it("returns success when webhook endpoint responds with status 200", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ status: "online", message: "ready" }),
      });

      const res = await testWebhookConnection("https://script.google.com/macros/s/AKfycbx_test/exec", {
        fetchFn: mockFetch as any,
      });

      expect(res.success).toBe(true);
      expect(res.status).toBe("online");
      expect(mockFetch).toHaveBeenCalledWith(
        "https://script.google.com/macros/s/AKfycbx_test/exec",
        expect.objectContaining({ method: "GET" })
      );
    });

    it("returns failure when webhook responds with HTTP error or network timeout", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: "Not Found",
        text: async () => "Not Found",
      });

      const res = await testWebhookConnection("https://script.google.com/macros/s/AKfycbx_bad/exec", {
        fetchFn: mockFetch as any,
      });

      expect(res.success).toBe(false);
      expect(res.message).toContain("404");
    });
  });

  describe("syncProductToGoogleSheets", () => {
    it("throws if shop profile has no webhook URL configured", async () => {
      const mockDb = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { ...mockProduct, shop_profile: { ...mockShopProfile, google_sheets_webhook_url: "" } },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      };

      await expect(
        syncProductToGoogleSheets(mockDb as any, "ws-1", "prod-1")
      ).rejects.toThrow(/webhook URL is not configured/i);
    });
  });
});
