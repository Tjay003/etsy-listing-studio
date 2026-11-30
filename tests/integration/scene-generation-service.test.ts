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
import { ValidationError, type Db } from "@/services/errors";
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
    const { variants } = await generateScenesForProduct(op.client, {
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

  async function grant(workspaceId: string, credits: number) {
    await adminClient().rpc("admin_adjust_credits", {
      p_workspace_id: workspaceId,
      p_credits_delta: credits,
      p_reason: "Scene edge-case grant",
      p_admin_email: "admin@studio.local",
    });
  }

  it("treats a non-integer count as 1 scene", async () => {
    const { op, workspaceId, product } = await createFixture();
    await grant(workspaceId, 200);
    const { variants } = await generateScenesForProduct(op.client, {
      workspaceId,
      productId: product.id,
      count: Number("abc"),
    });
    expect(variants).toHaveLength(1);
  });

  it("rejects an unknown provider before reserving credits", async () => {
    const { op, workspaceId, product } = await createFixture();
    await grant(workspaceId, 200);
    // Inherited Object.prototype names must not pass as providers either.
    for (const provider of ["midjourney", "toString", "constructor", "__proto__"]) {
      await expect(
        generateScenesForProduct(op.client, {
          workspaceId,
          productId: product.id,
          provider: provider as never,
        })
      ).rejects.toBeInstanceOf(ValidationError);
    }
    const { count } = await adminClient()
      .from("credit_reservations")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId);
    expect(count).toBe(0);
  });

  it("returns the credits actually settled, matching the wallet change", async () => {
    const { op, workspaceId, product } = await createFixture();
    await grant(workspaceId, 200);
    const before = await getWallet(op.client, workspaceId);
    const { creditsDeducted } = await generateScenesForProduct(op.client, {
      workspaceId,
      productId: product.id,
      provider: "google-nanobanana",
      count: 2,
    });
    const after = await getWallet(op.client, workspaceId);
    expect(creditsDeducted).toBe(78); // 2 x $0.039 at 1000 credits/USD
    expect(before.topup_credits_balance - after.topup_credits_balance).toBe(78);
  });

  it("keeps and charges only the scenes that were saved when an upload fails", async () => {
    const { op, workspaceId, product } = await createFixture();
    await grant(workspaceId, 200);
    let uploads = 0;
    const failing = new MemoryStorageService("https://test-r2.local");
    const realUpload = failing.upload.bind(failing);
    failing.upload = async (input) => {
      uploads += 1;
      if (uploads === 2) throw new Error("R2 down");
      return realUpload(input);
    };
    setStorageServiceForTesting(failing);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const before = await getWallet(op.client, workspaceId);
    const { variants, creditsDeducted } = await generateScenesForProduct(op.client, {
      workspaceId,
      productId: product.id,
      provider: "openai-gpt-image",
      count: 2,
    });
    const after = await getWallet(op.client, workspaceId);

    expect(variants).toHaveLength(1);
    expect(await listSceneVariants(op.client, workspaceId, product.id)).toHaveLength(1);
    expect(creditsDeducted).toBe(41);
    expect(before.topup_credits_balance - after.topup_credits_balance).toBe(41);
  });

  it("charges nothing when no scene could be saved", async () => {
    const { op, workspaceId, product } = await createFixture();
    await grant(workspaceId, 200);
    const failing = new MemoryStorageService("https://test-r2.local");
    failing.upload = async () => {
      throw new Error("R2 down");
    };
    setStorageServiceForTesting(failing);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const before = await getWallet(op.client, workspaceId);
    await expect(
      generateScenesForProduct(op.client, { workspaceId, productId: product.id, count: 2 })
    ).rejects.toThrow(/R2 down/);
    const after = await getWallet(op.client, workspaceId);
    expect(after.topup_credits_balance).toBe(before.topup_credits_balance);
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
      const { variants } = await generateScenesForProduct(op.client, {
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

    const {
      variants: [variant],
    } = await generateScenesForProduct(op.client, {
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

    const {
      variants: [variant],
    } = await generateScenesForProduct(op.client, {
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
