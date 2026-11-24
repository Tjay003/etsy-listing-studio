import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import sharp from "sharp";
import { adminClient, createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import {
  POST as generateScenesRoute,
  GET as listScenesRoute,
} from "@/app/api/workspaces/[workspaceId]/products/[productId]/scenes/route";
import {
  PATCH as patchSceneRoute,
  DELETE as deleteSceneRoute,
} from "@/app/api/workspaces/[workspaceId]/products/[productId]/scenes/[variantId]/route";
import {
  setStorageServiceForTesting,
  MemoryStorageService,
} from "@/services/storage-service";
import {
  setImageProviderForTesting,
  FakeImageProvider,
} from "@/services/image-provider-adapter";

describe("Scene API Routes (Seam 3)", () => {
  let memoryStorage: MemoryStorageService;
  const originalFetch = globalThis.fetch;
  let sampleProductPng: Buffer;

  beforeEach(async () => {
    memoryStorage = new MemoryStorageService();
    setStorageServiceForTesting(memoryStorage);
    setImageProviderForTesting(new FakeImageProvider());

    sampleProductPng = await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 4,
        background: { r: 50, g: 150, b: 250, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
          ? input.toString()
          : (input as Request).url;
      if (url.includes("alicdn.com") || url.includes("aliexpress-media.com")) {
        return new Response(sampleProductPng, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      return originalFetch(input, init);
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    setStorageServiceForTesting(null);
    setImageProviderForTesting(null);
    vi.restoreAllMocks();
  });

  async function createFixture() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const shop = await createShopProfile(op.client, workspaceId, {
      shop_name: "API Test Shop",
    });

    const ingest = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      title: "API Product",
      mainImages: ["https://ae01.alicdn.com/kf/photo1.jpg"],
    });

    const {
      data: { session },
    } = await op.client.auth.getSession();
    const token = session?.access_token;

    await adminClient().rpc("admin_adjust_credits", {
      p_workspace_id: workspaceId,
      p_credits_delta: 200,
      p_reason: "Scene API test grant",
      p_admin_email: "admin@studio.local",
    });

    return { op, workspaceId, product: ingest.product, token };
  }

  it("POST /scenes generates variants and GET /scenes lists them", async () => {
    const { workspaceId, product, token } = await createFixture();

    const postReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${product.id}/scenes`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          provider: "openai-gpt-image",
          preset_key: "desk_flat_lay",
          strict_product_lock: true,
          count: 2,
        }),
      }
    );

    const postRes = await generateScenesRoute(postReq, {
      params: { workspaceId, productId: product.id },
    });

    expect(postRes.status).toBe(200);
    const postData = await postRes.json();
    expect(postData.ok).toBe(true);
    expect(postData.variants).toHaveLength(2);
    expect(postData.variants[0].preset_key).toBe("desk_flat_lay");
    expect(postData.variants[0].strict_product_lock).toBe(true);

    // List scenes
    const getReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${product.id}/scenes`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const getRes = await listScenesRoute(getReq, {
      params: { workspaceId, productId: product.id },
    });

    expect(getRes.status).toBe(200);
    const getData = await getRes.json();
    expect(getData.ok).toBe(true);
    expect(getData.variants).toHaveLength(2);
  });

  it("PATCH /scenes/[variantId] toggles approval and DELETE removes variant", async () => {
    const { workspaceId, product, token } = await createFixture();

    // 1. Generate 1 variant
    const postReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${product.id}/scenes`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ count: 1 }),
      }
    );
    const postRes = await generateScenesRoute(postReq, {
      params: { workspaceId, productId: product.id },
    });
    const postData = await postRes.json();
    const variantId = postData.variants[0].id;

    // 2. Approve variant
    const patchReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${product.id}/scenes/${variantId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ approved: true }),
      }
    );
    const patchRes = await patchSceneRoute(patchReq, {
      params: { workspaceId, productId: product.id, variantId },
    });
    expect(patchRes.status).toBe(200);
    const patchData = await patchRes.json();
    expect(patchData.ok).toBe(true);
    expect(patchData.variant.approved).toBe(true);

    // 3. Delete variant
    const delReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${product.id}/scenes/${variantId}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );
    const delRes = await deleteSceneRoute(delReq, {
      params: { workspaceId, productId: product.id, variantId },
    });
    expect(delRes.status).toBe(200);
    const delData = await delRes.json();
    expect(delData.ok).toBe(true);
  });

  it("POST /scenes returns 503 when AI scene generation is disabled outside test env", async () => {
    const { workspaceId, product, token } = await createFixture();

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GOOGLE_API_KEY", "");
    vi.stubEnv("GEMINI_IMAGE_API_KEY", "");
    vi.stubEnv("AI_SCENES_ENABLED", "");
    vi.stubEnv("ENABLE_MOCK_SCENES", "");

    const postReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${product.id}/scenes`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ count: 1 }),
      }
    );

    const postRes = await generateScenesRoute(postReq, {
      params: { workspaceId, productId: product.id },
    });

    expect(postRes.status).toBe(503);
    const data = await postRes.json();
    expect(data.error).toBe(
      "AI Scene Generation is currently disabled. Add OPENAI_API_KEY, GEMINI_IMAGE_API_KEY, or AI_SCENES_ENABLED=true to enable."
    );
  });
});
