import { describe, it, expect, beforeEach } from "vitest";
import { createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";
import { POST as ingestRoute } from "@/app/api/workspaces/[workspaceId]/products/ingest/route";
import { POST as uploadRoute } from "@/app/api/workspaces/[workspaceId]/products/upload/route";
import { GET as listRoute } from "@/app/api/workspaces/[workspaceId]/products/route";
import { PATCH as patchRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/route";
import {
  setStorageServiceForTesting,
  MemoryStorageService,
} from "@/services/storage-service";

describe("Product API Routes (Seam C)", () => {
  beforeEach(() => {
    setStorageServiceForTesting(new MemoryStorageService());
  });

  it("ingests an AliExpress product via POST /api/workspaces/[id]/products/ingest with Bearer auth", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const {
      data: { session },
    } = await op.client.auth.getSession();
    const token = session?.access_token;
    expect(token).toBeTruthy();

    const request = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/ingest`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          shopProfileId: shop.id,
          sourceUrl: "https://www.aliexpress.com/item/1005001234567890.html",
          title: "Velvet Ring Box",
          supplierPrice: "$2.10",
          quotationPrice: "$18.00",
          mainImages: ["https://ae01.alicdn.com/kf/ring1.jpg"],
          variationImages: [{ url: "https://ae01.alicdn.com/kf/ring_green.jpg", name: "Emerald" }],
          descriptionImages: ["https://ae01.alicdn.com/kf/ring_desc.jpg"],
        }),
      }
    );

    const res = await ingestRoute(request, { params: Promise.resolve({ workspaceId }) });
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.ok).toBe(true);
    expect(data.itemNumber).toBe("#001");
    expect(data.imageCounts).toEqual({ main: 1, variation: 1, description: 1 });
  });

  it("rejects unauthorized or invalid token requests with 401", async () => {
    const fakeWsId = "00000000-0000-0000-0000-000000000000";
    const request = new Request(
      `http://localhost:3000/api/workspaces/${fakeWsId}/products/ingest`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer invalid-token",
        },
        body: JSON.stringify({
          sourceUrl: "https://www.aliexpress.com/item/1005001234567890.html",
        }),
      }
    );

    const res = await ingestRoute(request, { params: Promise.resolve({ workspaceId: fakeWsId }) });
    expect(res.status).toBe(401);
  });

  it("lists and patches products via API with Bearer auth", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const {
      data: { session },
    } = await op.client.auth.getSession();
    const token = session?.access_token;

    // Ingest one product first
    const ingestReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/ingest`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          shopProfileId: shop.id,
          sourceUrl: "https://www.aliexpress.com/item/1005007777777777.html",
          title: "Wooden Watch Organizer",
          mainImages: ["https://ae01.alicdn.com/kf/watch1.jpg"],
        }),
      }
    );
    const ingestRes = await ingestRoute(ingestReq, { params: Promise.resolve({ workspaceId }) });
    const { product } = await ingestRes.json();

    // List products
    const listReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products?shopProfileId=${shop.id}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );
    const listRes = await listRoute(listReq, { params: Promise.resolve({ workspaceId }) });
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.products).toHaveLength(1);
    expect(listData.products[0].id).toBe(product.id);

    // Patch product
    const patchReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${product.id}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          quotation_price: "$45.00",
        }),
      }
    );
    const patchRes = await patchRoute(patchReq, {
      params: Promise.resolve({ workspaceId, productId: product.id }),
    });
    expect(patchRes.status).toBe(200);
    const patchData = await patchRes.json();
    expect(patchData.product.quotation_price).toBe("$45.00");
  });

  it("uploads raw photos via POST /api/workspaces/[id]/products/upload with FormData", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const {
      data: { session },
    } = await op.client.auth.getSession();
    const token = session?.access_token;

    const formData = new FormData();
    formData.append("shopProfileId", shop.id);
    formData.append("title", "Raw Artisan Bowl");
    formData.append("notes", "Hand carved teak wood");
    // The route sniffs the bytes, so the photo needs a real JPEG signature.
    const blob1 = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])], {
      type: "image/jpeg",
    });
    formData.append("files", blob1, "bowl_top.jpg");

    const uploadReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/upload`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      }
    );

    const uploadRes = await uploadRoute(uploadReq, {
      params: Promise.resolve({ workspaceId }),
    });
    expect(uploadRes.status).toBe(200);
    const uploadData = await uploadRes.json();
    expect(uploadData.ok).toBe(true);
    expect(uploadData.product.title).toBe("Raw Artisan Bowl");
    expect(uploadData.product.source_domain).toBe("manual");
    expect(uploadData.imageCounts.main).toBe(1);
  });
});
