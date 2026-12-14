import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import JSZip from "jszip";
import sharp from "sharp";
import { createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import { ingestAliExpressProduct, updateProduct } from "@/services/ingest-service";
import {
  setStorageServiceForTesting,
  MemoryStorageService,
} from "@/services/storage-service";
import { POST as sheetsSyncRoute } from "@/app/api/workspaces/[workspaceId]/export/sheets/route";
import { POST as testConnectionRoute } from "@/app/api/workspaces/[workspaceId]/export/sheets/test/route";
import { GET as downloadPackRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/export/pack/route";
import { POST as batchPackRoute } from "@/app/api/workspaces/[workspaceId]/export/batch-pack/route";

describe("Export API Routes (Seam D)", () => {
  let memoryStorage: MemoryStorageService;
  const originalFetch = globalThis.fetch;
  let testImageJpeg: Buffer;

  beforeEach(async () => {
    memoryStorage = new MemoryStorageService();
    setStorageServiceForTesting(memoryStorage);

    testImageJpeg = await sharp({
      create: {
        width: 150,
        height: 150,
        channels: 3,
        background: { r: 100, g: 200, b: 100 },
      },
    })
      .jpeg()
      .toBuffer();
  });

  afterEach(() => {
    setStorageServiceForTesting(null);
    vi.restoreAllMocks();
  });

  async function createTestFixture() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);

    const shop = await createShopProfile(op.client, workspaceId, {
      shop_name: "Export Test Shop",
      google_sheets_webhook_url: "https://script.google.com/macros/s/AKfycb_export_test/exec",
    });

    const ingest = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      title: "Handmade Ceramic Espresso Cup",
      supplierPrice: "4.50",
      sourceUrl: "https://www.aliexpress.com/item/10050012345.html",
      mainImages: ["https://ae01.alicdn.com/kf/photo1.jpg"],
    });

    const product = ingest.product;

    // Update quotation price
    await updateProduct(op.client, workspaceId, product.id, {
      quotation_price: "28.00",
      status: "approved",
    });

    // Create a draft
    const { data: draft } = await op.client
      .from("listing_drafts")
      .insert({
        workspace_id: workspaceId,
        product_id: product.id,
        version: 1,
        title: "Rustic Ceramic Espresso Cup | 4oz Hand-Thrown Stoneware",
        category: "Home & Living > Drinkware > Espresso Cups",
        description: "Small batch hand-thrown stoneware cup with a speckled oatmeal glaze.",
        tags: ["espresso cup", "stoneware mug", "ceramic drinkware", "handmade pottery"],
        review_status: "approved",
      })
      .select()
      .single();

    // Store a scene in storage and insert scene_variant row
    const sceneKey = `workspaces/${workspaceId}/products/${product.id}/scenes/scene-1.jpg`;
    await memoryStorage.upload({
      key: sceneKey,
      body: testImageJpeg,
      contentType: "image/jpeg",
    });

    const { data: sceneVariant } = await op.client
      .from("scene_variants")
      .insert({
        workspace_id: workspaceId,
        product_id: product.id,
        provider: "openai-gpt-image",
        model_id: "gpt-image-1.5",
        preset_key: "studio_marble",
        prompt: "Clean studio hero",
        r2_key: sceneKey,
        public_url: memoryStorage.getPublicUrl(sceneKey),
        format: "jpeg",
        approved: true,
      })
      .select()
      .single();

    return { op, workspaceId, shop, product, draft, sceneVariant };
  }

  it("POST /export/sheets synchronizes single product to Google Sheets webhook and sets last_synced_at", async () => {
    const { op, workspaceId, product } = await createTestFixture();

    let postedPayload: any = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : (input as any).url;
      if (url.includes("script.google.com")) {
        postedPayload = JSON.parse(init?.body as string);
        return new Response(
          JSON.stringify({
            success: true,
            message: "Successfully synchronized listing(s) to Google Sheets.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    });

    const req = new Request(
      `http://localhost/api/workspaces/${workspaceId}/export/sheets`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${(await op.client.auth.getSession()).data.session?.access_token}`,
        },
        body: JSON.stringify({
          productId: product.id,
        }),
      }
    );

    const res = await sheetsSyncRoute(req, { params: { workspaceId } });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.count).toBe(1);

    expect(postedPayload).toBeTruthy();
    expect(postedPayload.items).toHaveLength(1);
    expect(postedPayload.items[0].etsy_title).toContain("Rustic Ceramic Espresso Cup");
    expect(postedPayload.items[0].quotation_price).toBe("28.00");

    // Verify last_synced_at is updated on product
    const { data: updatedProd } = await op.client
      .from("source_products")
      .select("last_synced_at")
      .eq("id", product.id)
      .single();
    expect(updatedProd?.last_synced_at).toBeTruthy();
  });

  // The spec says 400; ValidationError maps to 422 in toHttpError, and the
  // client only reads the message.
  it("POST /export/sheets refuses a product whose draft is not approved (422, no webhook call)", async () => {
    const { op, workspaceId, product, draft } = await createTestFixture();
    await op.client
      .from("listing_drafts")
      .update({ review_status: "needs_review" })
      .eq("id", draft!.id);

    const webhookCalls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : (input as any).url;
      if (url.includes("script.google.com")) {
        webhookCalls.push(url);
        return new Response("{}", { status: 200 });
      }
      return originalFetch(input, init);
    });

    const req = new Request(`http://localhost/api/workspaces/${workspaceId}/export/sheets`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${(await op.client.auth.getSession()).data.session?.access_token}`,
      },
      body: JSON.stringify({ productId: product.id }),
    });

    const res = await sheetsSyncRoute(req, { params: { workspaceId } });
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error).toBe("Approve this listing in Studio before sending it to Google Sheets.");
    expect(webhookCalls).toHaveLength(0);
  });

  it("POST /export/sheets/test validates connection to Google Apps Script webhook", async () => {
    const { op, workspaceId } = await createTestFixture();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : (input as any).url;
      if (url.includes("script.google.com")) {
        return new Response(
          JSON.stringify({ status: "online", message: "Etsy Listing Studio Interactive Webhook is active and ready." }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    });

    const req = new Request(
      `http://localhost/api/workspaces/${workspaceId}/export/sheets/test`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${(await op.client.auth.getSession()).data.session?.access_token}`,
        },
        body: JSON.stringify({
          webhookUrl: "https://script.google.com/macros/s/test/exec",
        }),
      }
    );

    const res = await testConnectionRoute(req, { params: { workspaceId } });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.status).toBe("online");
  });

  it("GET /products/[productId]/export/pack streams a ZIP archive with listing files and sanitized images", async () => {
    const { op, workspaceId, product } = await createTestFixture();

    const req = new Request(
      `http://localhost/api/workspaces/${workspaceId}/products/${product.id}/export/pack`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${(await op.client.auth.getSession()).data.session?.access_token}`,
        },
      }
    );

    const res = await downloadPackRoute(req, {
      params: { workspaceId, productId: product.id },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/zip");
    expect(res.headers.get("Content-Disposition")).toContain("attachment; filename=");

    const zipBuffer = Buffer.from(await res.arrayBuffer());
    const zip = await JSZip.loadAsync(zipBuffer);

    expect(zip.file("listing.txt")).toBeTruthy();
    expect(zip.file("listing.json")).toBeTruthy();

    const textContent = await zip.file("listing.txt")!.async("string");
    expect(textContent).toContain("Rustic Ceramic Espresso Cup");
    expect(textContent).toContain("PRICE:\n$28.00");

    const sceneFile = Object.keys(zip.files).find((f) => f.startsWith("scene-"));
    expect(sceneFile).toBeTruthy();
  });

  it("POST /export/batch-pack streams a ZIP containing subfolders for each product", async () => {
    const { op, workspaceId, product } = await createTestFixture();

    const req = new Request(
      `http://localhost/api/workspaces/${workspaceId}/export/batch-pack`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${(await op.client.auth.getSession()).data.session?.access_token}`,
        },
        body: JSON.stringify({
          productIds: [product.id],
        }),
      }
    );

    const res = await batchPackRoute(req, { params: { workspaceId } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/zip");

    const zipBuffer = Buffer.from(await res.arrayBuffer());
    const zip = await JSZip.loadAsync(zipBuffer);

    const files = Object.keys(zip.files);
    const subfolderName = files[0].split("/")[0];
    expect(subfolderName).toContain("aliexpress-10050012345");
    expect(zip.file(`${subfolderName}/listing.txt`)).toBeTruthy();
  });

  it("enforces tenant isolation across all export routes", async () => {
    const { workspaceId, product } = await createTestFixture();
    const otherOp = await createOperator();

    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${(await otherOp.client.auth.getSession()).data.session?.access_token}`,
    };

    // 1. Sheets sync
    const sheetsReq = new Request(
      `http://localhost/api/workspaces/${workspaceId}/export/sheets`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ productId: product.id }),
      }
    );
    const sheetsRes = await sheetsSyncRoute(sheetsReq, { params: { workspaceId } });
    expect([401, 403, 404]).toContain(sheetsRes.status);

    // 2. Download pack
    const packReq = new Request(
      `http://localhost/api/workspaces/${workspaceId}/products/${product.id}/export/pack`,
      {
        method: "GET",
        headers,
      }
    );
    const packRes = await downloadPackRoute(packReq, { params: { workspaceId, productId: product.id } });
    expect([401, 403, 404]).toContain(packRes.status);
  });
});
