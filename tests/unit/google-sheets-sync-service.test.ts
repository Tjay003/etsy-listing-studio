import { describe, it, expect, vi } from "vitest";
import {
  build13ColumnPayload,
  testWebhookConnection,
  syncProductToGoogleSheets,
  syncBatchToGoogleSheets,
  isSheetEligible,
  shouldResyncSheetRow,
} from "@/services/google-sheets-sync-service";
import { ValidationError } from "@/services/errors";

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

    it("refuses a product with no approved draft and never calls the webhook", async () => {
      const productRow = { ...mockProduct, shop_profile: mockShopProfile };
      const from = vi.fn((table: string) => {
        const chain: any = {};
        for (const m of ["select", "eq", "order", "in", "update"]) chain[m] = () => chain;
        chain.maybeSingle = async () => ({ data: productRow, error: null });
        chain.then = (resolve: (v: unknown) => unknown) =>
          Promise.resolve(
            table === "listing_drafts"
              ? { data: [{ ...mockDraft, review_status: "needs_review" }], error: null }
              : { data: [], error: null }
          ).then(resolve);
        return chain;
      });
      const webhookFetch = vi.fn();

      const run = syncProductToGoogleSheets({ from } as any, "ws-1", "prod-1", {
        webhookFetch: webhookFetch as any,
      });
      await expect(run).rejects.toBeInstanceOf(ValidationError);
      await expect(run).rejects.toThrow(
        "Approve this listing in Studio before sending it to Google Sheets."
      );
      expect(webhookFetch).not.toHaveBeenCalled();
    });
  });

  describe("isSheetEligible", () => {
    it("needs an approved draft with a non-empty title", () => {
      expect(isSheetEligible({ approvedDraft: mockDraft })).toBe(true);
      expect(isSheetEligible({ approvedDraft: { ...mockDraft, title: "   " } })).toBe(false);
      expect(isSheetEligible({ approvedDraft: { ...mockDraft, review_status: "needs_review" } as any })).toBe(false);
      expect(isSheetEligible({ approvedDraft: null })).toBe(false);
    });
  });

  describe("shouldResyncSheetRow", () => {
    it.each([
      [{ wasSynced: false, hasApprovedDraft: true, change: "reapproved" }, false],
      [{ wasSynced: true, hasApprovedDraft: true, change: "reapproved" }, true],
      [{ wasSynced: true, hasApprovedDraft: true, change: "price" }, true],
      [{ wasSynced: true, hasApprovedDraft: false, change: "price" }, false],
    ] as const)("%o -> %s", (input, expected) => {
      expect(shouldResyncSheetRow(input)).toBe(expected);
    });
  });
  describe("syncBatchToGoogleSheets", () => {
    const shop = { ...mockShopProfile };
    const draft = (product_id: string, version: number, review_status: string) => ({
      ...mockDraft,
      id: `${product_id}-v${version}`,
      product_id,
      version,
      title: `${product_id} v${version}`,
      review_status,
    });
    const drafts = [
      draft("prod-a", 1, "approved"),
      draft("prod-a", 2, "needs_review"),
      draft("prod-b", 1, "needs_review"),
    ];
    const scenes = [{ ...mockScenes[0], id: "scene-c", product_id: "prod-c", approved: true }];
    const product = (id: string, item_number: number) => ({
      ...mockProduct,
      id,
      item_number,
      status: "draft" as const,
      shop_profile: shop,
    });
    const products = [product("prod-a", 1), product("prod-b", 2), product("prod-c", 3)];

    // A fake client that answers like PostgREST: the products query carries
    // each product's embedded drafts and scenes; direct table reads filter by
    // the product_id they were given.
    function fakeDb() {
      const reads: string[] = [];
      const from = vi.fn((table: string) => {
        const filters: Record<string, unknown> = {};
        let op = "select";
        const result = () => {
          if (op === "update") return { data: null, error: null };
          reads.push(table);
          const pid = filters.product_id;
          if (table === "listing_drafts") {
            const rows = drafts.filter((d) => d.product_id === pid);
            return { data: rows.sort((a, b) => b.version - a.version), error: null };
          }
          if (table === "scene_variants") {
            return { data: scenes.filter((sc) => sc.product_id === pid), error: null };
          }
          const byVersion = (rows: typeof drafts) => [...rows].sort((a, b) => b.version - a.version);
          return {
            data: products.map((prod) => {
              const own = drafts.filter((d) => d.product_id === prod.id);
              return {
                ...prod,
                approved_draft: byVersion(own.filter((d) => d.review_status === "approved")).slice(0, 1),
                latest_draft: byVersion(own).slice(0, 1),
                scene_variants: scenes.filter((sc) => sc.product_id === prod.id),
              };
            }),
            error: null,
          };
        };
        const chain: any = {
          then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
            Promise.resolve(result()).then(resolve, reject),
        };
        for (const m of ["select", "is", "in", "order", "limit", "update"]) {
          chain[m] = (..._args: unknown[]) => {
            if (m === "update") op = "update";
            return chain;
          };
        }
        chain.eq = (col: string, value: unknown) => {
          filters[col] = value;
          return chain;
        };
        return chain;
      });
      return { db: { from } as any, reads };
    }

    it("reads drafts and scenes for the whole batch in a constant number of queries", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
      try {
        const { db, reads } = fakeDb();
        const webhookFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });

        const res = await syncBatchToGoogleSheets(db, "ws-1", { webhookFetch: webhookFetch as any });

        expect(res.syncedIds).toEqual(["prod-a"]);
        // 3 products used to cost 1 + 2 per product = 7 reads.
        expect(reads).toEqual(["source_products"]);

        // Only the approved draft is sent, even over a newer unapproved one.
        const body = JSON.parse(webhookFetch.mock.calls[0][1].body);
        expect(body.items).toEqual([
          build13ColumnPayload({ product: products[0], shopProfile: shop, draft: drafts[0], scenes: [] }),
        ]);
        expect(body.items[0].etsy_title).toBe("prod-a v1");
      } finally {
        vi.useRealTimers();
      }
    });

    it("sends only approved products and reports the others as skipped", async () => {
      const { db } = fakeDb();
      const webhookFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });

      const res = await syncBatchToGoogleSheets(db, "ws-1", { webhookFetch: webhookFetch as any });

      expect(res.count).toBe(1);
      expect(res.skipped).toEqual([
        { id: "prod-b", reason: "not_approved" },
        { id: "prod-c", reason: "not_approved" },
      ]);
      const body = JSON.parse(webhookFetch.mock.calls[0][1].body);
      expect(body.count).toBe(1);
      expect(body.items.map((r: { etsy_title: string }) => r.etsy_title)).toEqual(["prod-a v1"]);
      for (const row of body.items) expect(row.etsy_title.trim()).not.toBe("");
    });

    it("never calls the webhook when nothing is approved", async () => {
      const { db } = fakeDb();
      const webhookFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      const approved = drafts.splice(0, 1)[0];
      try {
        const res = await syncBatchToGoogleSheets(db, "ws-1", { webhookFetch: webhookFetch as any });
        expect(webhookFetch).not.toHaveBeenCalled();
        expect(res.count).toBe(0);
        expect(res.syncedIds).toEqual([]);
        expect(res.skipped).toHaveLength(3);
      } finally {
        drafts.unshift(approved);
      }
    });
  });
});
