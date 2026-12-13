import { describe, it, expect, vi } from "vitest";
import JSZip from "jszip";
import sharp from "sharp";
import {
  createListingPackZip,
  createBatchListingPacksZip,
  formatListingText,
  formatListingJson,
  fetchProductExportBundle,
  fetchBatchProductExportBundles,
} from "@/services/listing-pack-export-service";
import { inspectImageMetadata } from "@/services/image-metadata-scrubber";

describe("ListingPackExportService (Seam C)", () => {
  const mockShop = {
    id: "shop-1",
    workspace_id: "ws-1",
    shop_name: "CozyCaseStudio",
    google_sheets_webhook_url: "https://script.google.com/test",
  };

  const mockProduct = {
    id: "prod-1",
    workspace_id: "ws-1",
    shop_profile_id: "shop-1",
    item_number: 42,
    source_key: "lavender-marble-case",
    source_url: "https://aliexpress.com/item/1005006213.html",
    title: "Supplier Phone Case",
    supplier_price: "3.12",
    quotation_price: "24.00",
    description_text: "Supplier raw specs",
    status: "approved" as const,
    edited_photos_ready: true,
  };

  const mockDraft = {
    id: "draft-1",
    product_id: "prod-1",
    workspace_id: "ws-1",
    version: 1,
    title: "Lavender Marble Case for iPhone 15 Pro",
    category: "Electronics & Accessories > Phone Cases",
    description: "A lovely marble design case offering full protection.",
    tags: ["marble phone case", "iphone 15 pro", "kawaii case"],
    review_status: "approved" as const,
    evidence: [{ claim: "Glossy finish", source: "printed_image_fact" }],
  };

  it("formats listing.txt with all required fields cleanly", () => {
    const text = formatListingText({
      product: mockProduct,
      draft: mockDraft,
    });

    expect(text).toContain("ITEM: #042");
    expect(text).toContain("TITLE:\nLavender Marble Case for iPhone 15 Pro");
    expect(text).toContain("CATEGORY:\nElectronics & Accessories > Phone Cases");
    expect(text).toContain("PRICE:\n$24.00");
    expect(text).toContain("SUPPLIER PRICE:\n$3.12");
    expect(text).toContain("TAGS:\nmarble phone case, iphone 15 pro, kawaii case");
    expect(text).toContain("DESCRIPTION:\nA lovely marble design case offering full protection.");
  });

  it("formats listing.json with schema metadata and evidence ledger", () => {
    const jsonStr = formatListingJson({
      product: mockProduct,
      shopProfile: mockShop,
      draft: mockDraft,
      sceneVariants: [],
    });

    const parsed = JSON.parse(jsonStr);
    expect(parsed.schema_version).toBe(1);
    expect(parsed.product.item_number_formatted).toBe("#042");
    expect(parsed.listing.title).toBe("Lavender Marble Case for iPhone 15 Pro");
    expect(parsed.evidence).toHaveLength(1);
  });

  it("creates a single product listing pack ZIP with sanitized assets and text/json descriptors", async () => {
    // Synthetic 100x100 JPEG image
    const rawImage = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 240, g: 100, b: 50 },
      },
    })
      .jpeg()
      .toBuffer();

    const mockScenes = [
      {
        id: "var-1",
        product_id: "prod-1",
        workspace_id: "ws-1",
        approved: true,
        preset_key: "studio_marble",
        format: "jpeg",
        r2_key: "workspaces/ws-1/scenes/var-1.jpeg",
        public_url: "https://r2.mock/var-1.jpeg",
      },
      {
        id: "var-2",
        product_id: "prod-1",
        workspace_id: "ws-1",
        approved: false, // Not approved! Should be omitted
        preset_key: "lifestyle",
        format: "jpeg",
        r2_key: "workspaces/ws-1/scenes/var-2.jpeg",
        public_url: "https://r2.mock/var-2.jpeg",
      },
    ];

    const mockFetchImage = vi.fn().mockResolvedValue({
      buffer: rawImage,
      contentType: "image/jpeg",
    });

    const pack = await createListingPackZip({
      product: mockProduct,
      shopProfile: mockShop,
      draft: mockDraft,
      sceneVariants: mockScenes,
      fetchImage: mockFetchImage,
    });

    expect(pack.filename).toContain("042-lavender-marble-case.zip");
    expect(pack.imageCount).toBe(1);

    // Unzip and inspect files
    const zip = await JSZip.loadAsync(pack.zipBuffer);
    expect(zip.file("listing.txt")).toBeTruthy();
    expect(zip.file("listing.json")).toBeTruthy();
    expect(zip.file("scene-01-studio_marble.jpeg")).toBeTruthy();
    expect(zip.file("scene-02-lifestyle.jpeg")).toBeNull();

    // Verify sanitized asset has 0 EXIF / 0 C2PA
    const imageInZip = await zip.file("scene-01-studio_marble.jpeg")!.async("nodebuffer");
    const audit = await inspectImageMetadata(imageInZip);
    expect(audit.hasC2PA).toBe(false);
    expect(audit.hasExif).toBe(false);
    expect(audit.hasXmp).toBe(false);
  });

  it("names scene-01 after the photo with position 1 (Gallery Order), not the first row returned", async () => {
    const red = await sharp({
      create: { width: 20, height: 20, channels: 3, background: { r: 230, g: 20, b: 20 } },
    })
      .jpeg()
      .toBuffer();
    const blue = await sharp({
      create: { width: 30, height: 30, channels: 3, background: { r: 20, g: 20, b: 230 } },
    })
      .jpeg()
      .toBuffer();

    const scenes = [
      {
        id: "first-row",
        approved: true,
        position: 2,
        preset_key: "desk_flat_lay",
        format: "jpeg",
        r2_key: "key-red",
      },
      {
        id: "main-photo",
        approved: true,
        position: 1,
        preset_key: "hand_held_lifestyle",
        format: "jpeg",
        r2_key: "key-blue",
      },
    ];
    const fetchImage = vi.fn(async (src: { r2Key?: string | null }) => ({
      buffer: src.r2Key === "key-blue" ? blue : red,
      contentType: "image/jpeg",
    }));

    const pack = await createListingPackZip({
      product: mockProduct,
      shopProfile: mockShop,
      draft: mockDraft,
      sceneVariants: scenes,
      fetchImage,
    });
    const zip = await JSZip.loadAsync(pack.zipBuffer);
    expect(zip.file("scene-01-hand_held_lifestyle.jpeg")).toBeTruthy();
    expect(zip.file("scene-02-desk_flat_lay.jpeg")).toBeTruthy();
    const first = await zip.file("scene-01-hand_held_lifestyle.jpeg")!.async("nodebuffer");
    expect((await sharp(first).metadata()).width).toBe(30);

    const batch = await createBatchListingPacksZip({
      items: [{ product: mockProduct, shopProfile: mockShop, draft: mockDraft, sceneVariants: scenes }],
      fetchImage,
    });
    const batchZip = await JSZip.loadAsync(batch.zipBuffer);
    expect(
      batchZip.file("[042] lavender-marble-case/scene-01-hand_held_lifestyle.jpeg")
    ).toBeTruthy();
  });

  it("creates batch listing packs ZIP containing per-product subfolders", async () => {
    const rawImage = await sharp({
      create: {
        width: 50,
        height: 50,
        channels: 3,
        background: { r: 50, g: 150, b: 200 },
      },
    })
      .jpeg()
      .toBuffer();

    const mockFetchImage = vi.fn().mockResolvedValue({
      buffer: rawImage,
      contentType: "image/jpeg",
    });

    const batch = await createBatchListingPacksZip({
      items: [
        {
          product: mockProduct,
          shopProfile: mockShop,
          draft: mockDraft,
          sceneVariants: [
            {
              id: "v-1",
              product_id: "prod-1",
              workspace_id: "ws-1",
              approved: true,
              preset_key: "desk_flatlay",
              format: "jpeg",
              r2_key: "key-1",
              public_url: "url-1",
            },
          ],
        },
      ],
      fetchImage: mockFetchImage,
    });

    expect(batch.productCount).toBe(1);
    expect(batch.totalImages).toBe(1);

    const zip = await JSZip.loadAsync(batch.zipBuffer);
    const subfolder = "[042] lavender-marble-case";
    expect(zip.file(`${subfolder}/listing.txt`)).toBeTruthy();
    expect(zip.file(`${subfolder}/listing.json`)).toBeTruthy();
    expect(zip.file(`${subfolder}/title.txt`)).toBeTruthy();
    expect(zip.file(`${subfolder}/description.txt`)).toBeTruthy();
    expect(zip.file(`${subfolder}/tags.txt`)).toBeTruthy();
    expect(zip.file(`${subfolder}/scene-01-desk_flatlay.jpeg`)).toBeTruthy();
  });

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
});
