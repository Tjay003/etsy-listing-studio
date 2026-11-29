import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import sharp from "sharp";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import {
  getWallet,
  topUpCredits,
  InsufficientCreditsError,
  setCreditSettlementDbForTesting,
} from "@/services/credit-wallet-service";
import type { Db } from "@/services/errors";
import {
  generateScenesForProduct,
  listSceneVariants,
  setVariantApproval,
  deleteSceneVariant,
  type GenerateSceneRequest,
} from "@/services/scene-generation-service";
import {
  setImageProviderForTesting,
  FakeImageProvider,
} from "@/services/image-provider-adapter";
import { setStorageServiceForTesting, MemoryStorageService } from "@/services/storage-service";
import { inspectImageMetadata } from "@/services/image-metadata-scrubber";

describe("SceneGenerationService (Seam 2)", () => {
  let memoryStorage: MemoryStorageService;
  const originalFetch = globalThis.fetch;
  const originalBilling = process.env.BILLING_ENABLED;
  let sampleProductPng: Buffer;

  beforeEach(async () => {
    memoryStorage = new MemoryStorageService("https://test-r2.local");
    setStorageServiceForTesting(memoryStorage);
    setImageProviderForTesting(new FakeImageProvider());

    sampleProductPng = await sharp({
      create: {
        width: 300,
        height: 300,
        channels: 4,
        background: { r: 50, g: 100, b: 200, alpha: 1 },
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
    if (originalBilling === undefined) {
      delete process.env.BILLING_ENABLED;
    } else {
      process.env.BILLING_ENABLED = originalBilling;
    }
    setImageProviderForTesting(null);
    setStorageServiceForTesting(null);
    vi.restoreAllMocks();
  });

  async function createFixture() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const shop = await createShopProfile(op.client, workspaceId, {
      shop_name: "Test Shop",
      brand_profile: "Minimalist Case Studio",
    });

    // Ingest sample product
    const ingestRes = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      title: "Test Geometric Phone Case",
      mainImages: [
        "https://ae01.alicdn.com/kf/S1.jpg",
        "https://ae01.alicdn.com/kf/S2.jpg",
      ],
      descriptionImages: ["https://ae01.alicdn.com/kf/S3.jpg"],
    });

    return { op, workspaceId, shop, product: ingestRes.product };
  }

  it("deducts usage-based credits per scene, generates, scrubs metadata, and persists to scene_variants", async () => {
    const { op, workspaceId, product } = await createFixture();
    await adminClient().rpc("admin_adjust_credits", {
      p_workspace_id: workspaceId,
      p_credits_delta: 200,
      p_reason: "Scene test grant",
      p_admin_email: "admin@studio.local",
    });

    const startWallet = await getWallet(op.client, workspaceId);

    // Request generation of 2 scenes (2 * $0.041 = $0.082 -> 82 credits)
    const variants = await generateScenesForProduct(op.client, {
      workspaceId,
      productId: product.id,
      provider: "openai-gpt-image",
      presetKey: "marble_wood_hero",
      count: 2,
      strictProductLock: true,
    });

    expect(variants).toHaveLength(2);
    expect(variants[0].product_id).toBe(product.id);
    expect(variants[0].workspace_id).toBe(workspaceId);
    expect(variants[0].provider).toBe("openai-gpt-image");
    expect(variants[0].strict_product_lock).toBe(true);
    expect(variants[0].preset_key).toBe("marble_wood_hero");
    expect(variants[0].approved).toBe(false);

    // Verify usage-based credits deducted: 82 credits
    const endWallet = await getWallet(op.client, workspaceId);
    expect(endWallet.topup_credits_balance).toBe(
      startWallet.topup_credits_balance - 82
    );

    // Verify scrub audit and clean buffer stored in R2
    expect(variants[0].scrub_audit).toBeDefined();
    expect(variants[0].scrub_audit.clean_verified).toBe(true);
    expect(variants[0].public_url).toContain("https://test-r2.local");

    // Download buffer from storage and inspect
    const storedBuffer = await memoryStorage.download(variants[0].r2_key);
    const inspection = await inspectImageMetadata(storedBuffer);
    expect(inspection.hasC2PA).toBe(false);
    expect(inspection.hasExif).toBe(false);
    expect(inspection.hasXmp).toBe(false);
  });

  it("keeps the saved scenes when settling the reservation fails after the paid call", async () => {
    const { op, workspaceId, product } = await createFixture();
    await adminClient().rpc("admin_adjust_credits", {
      p_workspace_id: workspaceId,
      p_credits_delta: 200,
      p_reason: "Scene settle failure test grant",
      p_admin_email: "admin@studio.local",
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    setCreditSettlementDbForTesting({
      rpc: async () => ({ data: null, error: { message: "settle exploded" } }),
    } as unknown as Db);
    try {
      const variants = await generateScenesForProduct(op.client, {
        workspaceId,
        productId: product.id,
        provider: "openai-gpt-image",
        count: 1,
      });
      expect(variants).toHaveLength(1);
      const listed = await listSceneVariants(op.client, workspaceId, product.id);
      expect(listed.map((v) => v.id)).toContain(variants[0].id);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      setCreditSettlementDbForTesting(null);
    }
  });

  it("blocks generation and throws InsufficientCreditsError when wallet has 0 credits even if BILLING_ENABLED is false", async () => {
    delete process.env.BILLING_ENABLED;
    const { op, workspaceId, product } = await createFixture();

    await expect(
      generateScenesForProduct(op.client, {
        workspaceId,
        productId: product.id,
        provider: "google-nanobanana",
        count: 1,
      })
    ).rejects.toBeInstanceOf(InsufficientCreditsError);

    const walletAfter = await getWallet(op.client, workspaceId);
    expect(walletAfter.monthly_credits_remaining).toBe(0);
    expect(walletAfter.topup_credits_balance).toBe(0);
  });

  it("reserves credits up front so parallel requests never overspend the Credit Wallet", async () => {
    const savedPerUsd = process.env.CREDITS_PER_USD;
    // $0.041 per openai scene * 97 credits/USD = 3.98 -> 4 credits per scene
    process.env.CREDITS_PER_USD = "97";
    try {
      const { op, workspaceId, product } = await createFixture();
      await adminClient().rpc("admin_adjust_credits", {
        p_workspace_id: workspaceId,
        p_credits_delta: 10,
        p_reason: "Reservation race test grant",
        p_admin_email: "admin@studio.local",
      });

      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          generateScenesForProduct(op.client, {
            workspaceId,
            productId: product.id,
            provider: "openai-gpt-image",
            count: 1,
          })
        )
      );

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected"
      );
      expect(fulfilled).toHaveLength(2);
      expect(rejected).toHaveLength(3);
      for (const r of rejected) {
        expect(r.reason).toBeInstanceOf(InsufficientCreditsError);
      }

      const wallet = await getWallet(op.client, workspaceId);
      expect(wallet.monthly_credits_remaining + wallet.topup_credits_balance).toBe(2);
    } finally {
      if (savedPerUsd === undefined) delete process.env.CREDITS_PER_USD;
      else process.env.CREDITS_PER_USD = savedPerUsd;
    }
  });

  it("toggling variant approval updates variant and source_products.edited_photos_ready", async () => {
    const { op, workspaceId, product } = await createFixture();
    await adminClient().rpc("admin_adjust_credits", {
      p_workspace_id: workspaceId,
      p_credits_delta: 100,
      p_reason: "Approval test grant",
      p_admin_email: "admin@studio.local",
    });

    const [variant] = await generateScenesForProduct(op.client, {
      workspaceId,
      productId: product.id,
      provider: "openai-gpt-image",
      count: 1,
    });

    // 1. Approve variant
    const approvedVariant = await setVariantApproval(op.client, {
      workspaceId,
      productId: product.id,
      variantId: variant.id,
      approved: true,
    });
    expect(approvedVariant.approved).toBe(true);

    // Check source_products.edited_photos_ready
    const { data: updatedProd } = await op.client
      .from("source_products")
      .select("edited_photos_ready")
      .eq("id", product.id)
      .single();
    expect(updatedProd?.edited_photos_ready).toBe(true);

    // 2. Unapprove variant
    const unapproved = await setVariantApproval(op.client, {
      workspaceId,
      productId: product.id,
      variantId: variant.id,
      approved: false,
    });
    expect(unapproved.approved).toBe(false);

    const { data: revertedProd } = await op.client
      .from("source_products")
      .select("edited_photos_ready")
      .eq("id", product.id)
      .single();
    expect(revertedProd?.edited_photos_ready).toBe(false);
  });

  it("can list and delete a variant from storage and database", async () => {
    const { op, workspaceId, product } = await createFixture();
    await adminClient().rpc("admin_adjust_credits", {
      p_workspace_id: workspaceId,
      p_credits_delta: 100,
      p_reason: "Delete test grant",
      p_admin_email: "admin@studio.local",
    });

    const [variant] = await generateScenesForProduct(op.client, {
      workspaceId,
      productId: product.id,
      provider: "openai-gpt-image",
      count: 1,
    });

    const listBefore = await listSceneVariants(op.client, workspaceId, product.id);
    expect(listBefore).toHaveLength(1);

    await deleteSceneVariant(op.client, workspaceId, product.id, variant.id);

    const listAfter = await listSceneVariants(op.client, workspaceId, product.id);
    expect(listAfter).toHaveLength(0);

    // Storage object should be deleted
    await expect(memoryStorage.download(variant.r2_key)).rejects.toThrow();
  });
});
