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
import { PUT as putSceneOrderRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/scenes/order/route";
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
      params: Promise.resolve({ workspaceId, productId: product.id }),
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
      params: Promise.resolve({ workspaceId, productId: product.id }),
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
      params: Promise.resolve({ workspaceId, productId: product.id }),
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
      params: Promise.resolve({ workspaceId, productId: product.id, variantId }),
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
      params: Promise.resolve({ workspaceId, productId: product.id, variantId }),
    });
    expect(delRes.status).toBe(200);
    const delData = await delRes.json();
    expect(delData.ok).toBe(true);
  });

  function sceneUrl(workspaceId: string, productId: string, suffix = "") {
    return `http://localhost:3000/api/workspaces/${workspaceId}/products/${productId}/scenes${suffix}`;
  }

  async function generateVariants(
    workspaceId: string,
    productId: string,
    token: string | undefined,
    count: number
  ): Promise<string[]> {
    const res = await generateScenesRoute(
      new Request(sceneUrl(workspaceId, productId), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ count }),
      }),
      { params: Promise.resolve({ workspaceId, productId }) }
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    return data.variants.map((v: { id: string }) => v.id);
  }

  async function patchVariant(
    workspaceId: string,
    productId: string,
    variantId: string,
    token: string | undefined,
    body: unknown
  ) {
    return patchSceneRoute(
      new Request(sceneUrl(workspaceId, productId, `/${variantId}`), {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ workspaceId, productId, variantId }) }
    );
  }

  async function putOrder(
    workspaceId: string,
    productId: string,
    token: string | undefined,
    orderedIds: unknown
  ) {
    return putSceneOrderRoute(
      new Request(sceneUrl(workspaceId, productId, "/order"), {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ orderedIds }),
      }),
      { params: Promise.resolve({ workspaceId, productId }) }
    );
  }

  async function positionsOf(productId: string) {
    const { data } = await adminClient()
      .from("scene_variants")
      .select("id,position,approved,alt_text")
      .eq("product_id", productId);
    return new Map((data ?? []).map((r) => [r.id, r]));
  }

  it("approve appends a Gallery Order position, un-approve clears it, PUT /scenes/order persists", async () => {
    const { workspaceId, product, token } = await createFixture();
    const [a, b, c] = await generateVariants(workspaceId, product.id, token, 3);

    for (const id of [a, b, c]) {
      const res = await patchVariant(workspaceId, product.id, id, token, { approved: true });
      expect(res.status).toBe(200);
    }
    let rows = await positionsOf(product.id);
    expect([a, b, c].map((id) => rows.get(id)?.position)).toEqual([1, 2, 3]);

    // PATCH returns the variant with its new position.
    const unapprove = await patchVariant(workspaceId, product.id, b, token, { approved: false });
    expect(unapprove.status).toBe(200);
    expect((await unapprove.json()).variant.position).toBeNull();
    rows = await positionsOf(product.id);
    expect(rows.get(b)?.position).toBeNull();

    const reapprove = await patchVariant(workspaceId, product.id, b, token, { approved: true });
    expect((await reapprove.json()).variant.position).toBe(4);

    const orderRes = await putOrder(workspaceId, product.id, token, [b, c, a]);
    expect(orderRes.status).toBe(200);
    rows = await positionsOf(product.id);
    expect([b, c, a].map((id) => rows.get(id)?.position)).toEqual([1, 2, 3]);

    // GET lists include position so a reload keeps the order.
    const getRes = await listScenesRoute(
      new Request(sceneUrl(workspaceId, product.id), {
        headers: { Authorization: `Bearer ${token}` },
      }),
      { params: Promise.resolve({ workspaceId, productId: product.id }) }
    );
    const listed = (await getRes.json()).variants as Array<{ id: string; position: number }>;
    expect(listed.find((v) => v.id === b)?.position).toBe(1);
  });

  it("PUT /scenes/order returns 400 unless the list is exactly the approved set", async () => {
    const { op, workspaceId, product, token } = await createFixture();
    const [a, b, unapproved] = await generateVariants(workspaceId, product.id, token, 3);
    await patchVariant(workspaceId, product.id, a, token, { approved: true });
    await patchVariant(workspaceId, product.id, b, token, { approved: true });

    const shop = await createShopProfile(op.client, workspaceId, { shop_name: "Other Shop" });
    const other = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      title: "Other Product",
      mainImages: ["https://ae01.alicdn.com/kf/photo2.jpg"],
    });
    const [otherId] = await generateVariants(workspaceId, other.product.id, token, 1);
    await patchVariant(workspaceId, other.product.id, otherId, token, { approved: true });

    for (const bad of [
      [a], // missing
      [a, b, crypto.randomUUID()], // extra
      [a, b, unapproved], // unapproved
      [a, b, otherId], // other product
      [a, a, b], // duplicate
      "not-an-array",
    ]) {
      const res = await putOrder(workspaceId, product.id, token, bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }

    const rows = await positionsOf(product.id);
    expect([a, b].map((id) => rows.get(id)?.position)).toEqual([1, 2]);
  });

  it("PUT /scenes/order and PATCH alt_text are 404 for another workspace's product", async () => {
    const { workspaceId, product, token } = await createFixture();
    const [a] = await generateVariants(workspaceId, product.id, token, 1);
    await patchVariant(workspaceId, product.id, a, token, { approved: true });

    const intruder = await createFixture();

    // Intruder's own workspace, victim's product and variant: hidden, so 404.
    const orderRes = await putOrder(intruder.workspaceId, product.id, intruder.token, [a]);
    expect(orderRes.status).toBe(404);
    const altRes = await patchVariant(intruder.workspaceId, product.id, a, intruder.token, {
      alt_text: "stolen",
    });
    expect(altRes.status).toBe(404);

    // Victim's workspace id: refused at the membership check.
    const crossRes = await putOrder(workspaceId, product.id, intruder.token, [a]);
    expect([403, 404]).toContain(crossRes.status);

    const rows = await positionsOf(product.id);
    expect(rows.get(a)?.position).toBe(1);
    expect(rows.get(a)?.alt_text).toBeNull();
  });

  it("PATCH /scenes/[variantId] saves, resets and validates alt_text", async () => {
    const { workspaceId, product, token } = await createFixture();
    const [a] = await generateVariants(workspaceId, product.id, token, 1);
    await patchVariant(workspaceId, product.id, a, token, { approved: true });

    const saved = await patchVariant(workspaceId, product.id, a, token, {
      alt_text: "  Brass lamp on oak desk ",
    });
    expect(saved.status).toBe(200);
    const savedData = await saved.json();
    expect(savedData.variant.alt_text).toBe("Brass lamp on oak desk");
    expect(savedData.variant.approved).toBe(true);
    expect((await positionsOf(product.id)).get(a)?.alt_text).toBe("Brass lamp on oak desk");

    const blank = await patchVariant(workspaceId, product.id, a, token, { alt_text: "" });
    expect(blank.status).toBe(200);
    expect((await positionsOf(product.id)).get(a)?.alt_text).toBe("");

    const tooLong = await patchVariant(workspaceId, product.id, a, token, {
      alt_text: "x".repeat(251),
    });
    expect(tooLong.status).toBe(400);
    expect((await positionsOf(product.id)).get(a)?.alt_text).toBe("");

    const reset = await patchVariant(workspaceId, product.id, a, token, { alt_text: null });
    expect(reset.status).toBe(200);
    expect((await positionsOf(product.id)).get(a)?.alt_text).toBeNull();

    const neither = await patchVariant(workspaceId, product.id, a, token, { foo: 1 });
    expect(neither.status).toBe(400);

    const wrongType = await patchVariant(workspaceId, product.id, a, token, { alt_text: 5 });
    expect(wrongType.status).toBe(400);

    // Approval PATCH still works alongside alt_text.
    const unapprove = await patchVariant(workspaceId, product.id, a, token, { approved: false });
    expect(unapprove.status).toBe(200);
    expect((await unapprove.json()).variant.approved).toBe(false);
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
      params: Promise.resolve({ workspaceId, productId: product.id }),
    });

    expect(postRes.status).toBe(503);
    const data = await postRes.json();
    expect(data.error).toBe(
      "AI Scene Generation is currently disabled. Add OPENAI_API_KEY, GEMINI_IMAGE_API_KEY, or AI_SCENES_ENABLED=true to enable."
    );
  });
});
