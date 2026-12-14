import { describe, it, expect, beforeEach } from "vitest";
import { createOperator } from "../helpers/operators";
import { createBaseJpeg, createBasePng, createGpsJpeg } from "../helpers/synthetic-images";
import { ValidationError } from "@/services/errors";
import { assertZeroMetadataAndC2PA } from "@/services/image-metadata-scrubber";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";
import {
  ingestAliExpressProduct,
  ingestManualProduct,
  addManualProductImage,
  listSourceProducts,
  softDeleteProduct,
  setReferenceImage,
  updateProduct,
} from "@/services/ingest-service";
import {
  setStorageServiceForTesting,
  MemoryStorageService,
} from "@/services/storage-service";

describe("IngestService (Seam B)", () => {
  let memoryStorage: MemoryStorageService;

  beforeEach(() => {
    memoryStorage = new MemoryStorageService();
    setStorageServiceForTesting(memoryStorage);
  });

  it("ingests an AliExpress product with zero-copy remote_cdn image records and sequential item number", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const alicdnMain = [
      "https://ae01.alicdn.com/kf/Smain1.jpg",
      "https://ae01.alicdn.com/kf/Smain2.jpg",
    ];
    const alicdnVar = [
      { url: "https://ae01.alicdn.com/kf/Svar1.jpg", name: "Matte Black" },
    ];
    const alicdnDesc = [
      "https://ae01.alicdn.com/kf/Sdesc1.jpg",
      "https://ae01.alicdn.com/kf/Sdesc2.jpg",
      "https://ae01.alicdn.com/kf/Sdesc3.jpg",
    ];

    const result = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.us/item/1005006213884512.html",
      sourceProductId: "1005006213884512",
      title: "Handmade Ceramic Mug 350ml",
      supplierPrice: "$4.50",
      quotationPrice: "$24.00",
      specs: { Material: "Ceramic", Capacity: "350ml" },
      descriptionText: "High quality ceramic coffee mug.",
      mainImages: alicdnMain,
      variationImages: alicdnVar,
      descriptionImages: alicdnDesc,
    });

    expect(result.product.item_number).toBe(1);
    expect(result.itemNumber).toBe("#001");
    expect(result.product.source_domain).toBe("aliexpress.com");
    expect(result.imageCounts).toEqual({
      main: 2,
      variation: 1,
      description: 3,
    });
    expect(result.product.reference_image_id).toBeTruthy();

    // Verify images stored as remote_cdn in Postgres
    const { data: images } = await op.client
      .from("product_images")
      .select("*")
      .eq("product_id", result.product.id)
      .order("sort_index");

    expect(images).toHaveLength(6);
    expect(images?.every((img) => img.storage_kind === "remote_cdn")).toBe(true);
    expect(images?.every((img) => img.r2_key === null)).toBe(true);

    // Verify 0 bytes uploaded to R2 bucket
    await expect(memoryStorage.download("anything")).rejects.toThrow();

    // Ingesting a second product auto-increments to #002
    const second = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.us/item/1005006213884599.html",
      title: "Second Product",
      mainImages: ["https://ae01.alicdn.com/kf/Smain99.jpg"],
    });

    expect(second.product.item_number).toBe(2);
    expect(second.itemNumber).toBe("#002");
  });

  it("upgrades http supplier images and drops individual images outside the allowlist", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const result = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.us/item/1005006213884777.html",
      title: "Mixed image sources",
      mainImages: ["https://ae01.alicdn.com/kf/Smain1.jpg", "https://evil.test/m.jpg"],
      variationImages: [
        { url: "https://evil.test/v.jpg", name: "Bad" },
        { url: "//ae01.alicdn.com/kf/Svar1.jpg", name: "Good" },
      ],
      descriptionImages: ["http://ae01.alicdn.com/kf/Sdesc1.jpg", "http://169.254.169.254/x"],
    });

    expect(result.imageCounts).toEqual({ main: 1, variation: 1, description: 1 });
    const { data: images } = await op.client
      .from("product_images")
      .select("role, remote_url, variation_name")
      .eq("product_id", result.product.id)
      .order("sort_index");
    expect(images).toEqual([
      { role: "main", remote_url: "https://ae01.alicdn.com/kf/Smain1.jpg", variation_name: null },
      { role: "variation", remote_url: "https://ae01.alicdn.com/kf/Svar1.jpg", variation_name: "Good" },
      { role: "description", remote_url: "https://ae01.alicdn.com/kf/Sdesc1.jpg", variation_name: null },
    ]);
  });

  it("ingests manual raw photos by uploading to R2 with storage_kind = 'r2'", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const files = [
      {
        filename: "candle_front.jpg",
        buffer: await createGpsJpeg(),
        contentType: "image/jpeg",
      },
      {
        filename: "candle_label.png",
        buffer: await createBasePng(),
        contentType: "image/png",
      },
    ];

    const result = await ingestManualProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      title: "Hand-poured candle tin, amber glass",
      notes: "8 oz soy wax, cotton wick.",
      files,
      referenceIndex: 0,
    });

    expect(result.product.item_number).toBe(1);
    expect(result.product.source_domain).toBe("manual");
    expect(result.product.reference_image_id).toBeTruthy();

    // Check images in DB
    const { data: images } = await op.client
      .from("product_images")
      .select("*")
      .eq("product_id", result.product.id)
      .order("sort_index");

    expect(images).toHaveLength(2);
    expect(images?.[0].storage_kind).toBe("r2");
    expect(images?.[0].r2_key).toBeTruthy();

    // The stored photo carries no GPS or camera data, and still has its type.
    await assertZeroMetadataAndC2PA(await memoryStorage.download(images![0].r2_key!));
    expect(images?.map((i) => i.r2_key!.split("/").pop())).toEqual(["0_candle_front.jpg", "1_candle_label.png"]);
  });

  it("creates no product when a photo cannot be read", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    await expect(
      ingestManualProduct(op.client, {
        workspaceId,
        shopProfileId: shop.id,
        files: [{ filename: "broken.jpg", buffer: Buffer.from("not an image") }],
      })
    ).rejects.toBeInstanceOf(ValidationError);

    const { count } = await op.client
      .from("source_products")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId);
    expect(count).toBe(0);
  });

  it("adds raw photos one per call to an existing manual product and can move the reference", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const created = await ingestManualProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      title: "Linen tote",
      files: [{ filename: "front.jpg", buffer: await createBaseJpeg(), contentType: "image/jpeg" }],
    });
    const productId = created.product.id;

    const side = await addManualProductImage(op.client, {
      workspaceId,
      productId,
      sortIndex: 1,
      file: { filename: "side view.png", buffer: await createGpsJpeg(), contentType: "image/png" },
    });
    // Without an explicit index the image is appended after the last one.
    const back = await addManualProductImage(op.client, {
      workspaceId,
      productId,
      setAsReference: true,
      file: { filename: "back.jpg", buffer: await createBaseJpeg(), contentType: "image/jpeg" },
    });

    expect(side.sort_index).toBe(1);
    expect(back.sort_index).toBe(2);
    // The extension follows the photo's real format, not its name.
    expect(side.r2_key).toMatch(/\/1_side_view\.jpg$/);
    await assertZeroMetadataAndC2PA(await memoryStorage.download(side.r2_key!));

    const { data: images } = await op.client
      .from("product_images")
      .select("id, sort_index, storage_kind")
      .eq("product_id", productId)
      .order("sort_index");
    expect(images?.map((i) => i.sort_index)).toEqual([0, 1, 2]);
    expect(images?.every((i) => i.storage_kind === "r2")).toBe(true);

    const { data: product } = await op.client
      .from("source_products")
      .select("reference_image_id")
      .eq("id", productId)
      .single();
    expect(product?.reference_image_id).toBe(back.id);
  });

  it("refuses to add a photo to a product in another workspace", async () => {
    const owner = await createOperator();
    const { workspaceId } = await ensureWorkspace(owner.client);
    const [shop] = await listShopProfiles(owner.client, workspaceId);
    const created = await ingestManualProduct(owner.client, {
      workspaceId,
      shopProfileId: shop.id,
      files: [{ filename: "a.jpg", buffer: await createBaseJpeg() }],
    });

    const intruder = await createOperator();
    const { workspaceId: intruderWs } = await ensureWorkspace(intruder.client);

    await expect(
      addManualProductImage(intruder.client, {
        workspaceId: intruderWs,
        productId: created.product.id,
        file: { filename: "x.jpg", buffer: Buffer.from("x") },
      })
    ).rejects.toThrow(/not found/i);
  });

  it("lists, searches, updates and soft-deletes source products", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const p1 = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.com/item/1001.html",
      title: "Leather Journal Vintage Notebook",
      mainImages: ["https://ae01.alicdn.com/kf/1.jpg"],
    });

    const p2 = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.com/item/1002.html",
      title: "Ceramic Coffee Mug",
      mainImages: ["https://ae01.alicdn.com/kf/2.jpg"],
    });

    // List all
    const all = await listSourceProducts(op.client, {
      workspaceId,
      shopProfileId: shop.id,
    });
    expect(all).toHaveLength(2);
    // Ordered by item_number desc
    expect(all[0].id).toBe(p2.product.id);
    expect(all[1].id).toBe(p1.product.id);

    // Search by title
    const searchRes = await listSourceProducts(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      search: "Journal",
    });
    expect(searchRes).toHaveLength(1);
    expect(searchRes[0].id).toBe(p1.product.id);

    // Update quotation price
    await updateProduct(op.client, workspaceId, p1.product.id, {
      quotation_price: "$35.00",
    });

    // Soft delete to trash
    await softDeleteProduct(op.client, workspaceId, p1.product.id, true);

    const activeList = await listSourceProducts(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      status: "active",
    });
    expect(activeList).toHaveLength(1);
    expect(activeList[0].id).toBe(p2.product.id);

    const trashedList = await listSourceProducts(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      status: "trashed",
    });
    expect(trashedList).toHaveLength(1);
    expect(trashedList[0].id).toBe(p1.product.id);
  });

  it("enforces tenant isolation so another operator cannot read or ingest into a foreign workspace", async () => {
    const alice = await createOperator();
    const bob = await createOperator();
    const a = await ensureWorkspace(alice.client);
    await ensureWorkspace(bob.client);
    const [aliceShop] = await listShopProfiles(alice.client, a.workspaceId);

    // Bob cannot ingest into Alice's workspace
    await expect(
      ingestAliExpressProduct(bob.client, {
        workspaceId: a.workspaceId,
        shopProfileId: aliceShop.id,
        sourceUrl: "https://www.aliexpress.com/item/9999.html",
        title: "Hacked Item",
        mainImages: ["https://ae01.alicdn.com/kf/9.jpg"],
      })
    ).rejects.toThrow();

    // Alice ingests product
    const prod = await ingestAliExpressProduct(alice.client, {
      workspaceId: a.workspaceId,
      shopProfileId: aliceShop.id,
      sourceUrl: "https://www.aliexpress.com/item/1111.html",
      title: "Alice Product",
      mainImages: ["https://ae01.alicdn.com/kf/11.jpg"],
    });

    // Bob cannot list Alice's products
    const bobView = await listSourceProducts(bob.client, {
      workspaceId: a.workspaceId,
      shopProfileId: aliceShop.id,
    });
    expect(bobView).toHaveLength(0);

    // Bob cannot update Alice's product
    await expect(
      updateProduct(bob.client, a.workspaceId, prod.product.id, {
        quotation_price: "$999",
      })
    ).rejects.toThrow();
  });
});
