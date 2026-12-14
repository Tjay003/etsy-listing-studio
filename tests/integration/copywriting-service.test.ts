import { describe, it, expect, afterEach } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace, setCopywritingMode } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { getWallet } from "@/services/credit-wallet-service";
import { MemoryStorageService, setStorageServiceForTesting } from "@/services/storage-service";
import {
  enqueueCopywritingJob,
  claimNextJob,
  getJobContext,
  updateJobProgress,
  completeJob,
  failJob,
  cancelJob,
  getListingDrafts,
  approveDraft,
  executeDirectApiJob,
  resetBuiltRecords,
} from "@/services/copywriting-service";
import type { CopywritingResultDraftV1 } from "@/lib/domain/contracts";

describe("CopywritingService (Seam 1)", () => {
  const originalBilling = process.env.BILLING_ENABLED;

  afterEach(() => {
    if (originalBilling === undefined) {
      delete process.env.BILLING_ENABLED;
    } else {
      process.env.BILLING_ENABLED = originalBilling;
    }
  });

  it("manages full lifecycle in cli_queue mode: enqueue, claim-next, progress, validation check, complete, and targeted tweaks", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const ingest = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.us/item/1005006213884512.html",
      sourceProductId: "1005006213884512",
      title: "Handmade Ceramic Mug 350ml",
      supplierPrice: "$4.50",
      quotationPrice: "$24.00",
      specs: { Material: "Ceramic", Capacity: "350ml" },
      descriptionText: "High quality ceramic coffee mug.",
      mainImages: ["https://ae01.alicdn.com/kf/Smain1.jpg"],
      variationImages: [{ url: "https://ae01.alicdn.com/kf/Svar1.jpg", name: "Matte Black" }],
      descriptionImages: ["https://ae01.alicdn.com/kf/Sdesc1.jpg"],
    });

    const product = ingest.product;

    // 1. Enqueue copywriting job in cli_queue mode
    const job = await enqueueCopywritingJob(op.client, workspaceId, {
      productId: product.id,
      kind: "copywriting.create",
      instruction: "Focus on rustic handmade morning coffee vibes",
    });

    expect(job.status).toBe("queued");
    expect(job.kind).toBe("copywriting.create");
    expect(job.product_id).toBe(product.id);

    // 2. Claim next job
    const claimed = await claimNextJob(op.client, workspaceId);
    expect(claimed).not.toBeNull();
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.status).toBe("processing");
    expect(claimed?.progress_stage).toBe("claimed");
    expect(claimed?.started_at).toBeTruthy();

    // 3. Fetch context
    const context = await getJobContext(op.client, job.id);
    expect(context.product.id).toBe(product.id);
    expect(context.product.title).toBe("Handmade Ceramic Mug 350ml");
    expect(context.shopProfile.id).toBe(shop.id);
    expect(context.images.length).toBeGreaterThan(0);

    // 4. Update progress
    const progressUpdate = await updateJobProgress(
      op.client,
      job.id,
      "synthesis",
      65,
      "Writing SEO title, tags & story"
    );
    expect(progressUpdate.progress_stage).toBe("synthesis");
    expect(progressUpdate.progress_percent).toBe(65);

    // 5. Complete job with invalid draft should fail
    const invalidDraft: CopywritingResultDraftV1 = {
      listing: {
        title: "x".repeat(150), // Exceeds 140 chars limit
        description: "According to supplier specifications, this is good.", // Banned phrase
        tags: ["tag1"],
        category: "Mugs",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    await expect(completeJob(op.client, job.id, invalidDraft)).rejects.toThrow(
      /validation failed/i
    );

    // 6. Complete job with valid draft -> creates version 1
    const validDraft: CopywritingResultDraftV1 = {
      listing: {
        title: "Rustic Handmade Ceramic Coffee Mug, 350ml Matte Finish Cup",
        description:
          "Start your morning with a handcrafted ceramic coffee mug featuring a soothing matte finish.\n\n- Capacity: 350ml\n- Material: Kiln-fired ceramic\n- Care: Hand wash recommended.",
        tags: [
          "ceramic coffee mug",
          "handmade mug",
          "pottery coffee cup",
          "matte black mug",
          "rustic kitchen gift",
        ],
        category: "Home & Living > Kitchen & Dining > Drink & Barware > Drinkware > Mugs",
        price: null,
      },
      evidence: [
        {
          id: "ev-1",
          field: "capacity",
          value: "350ml",
          kind: "supplier_fact",
          source_path: "specs",
          excerpt: "Capacity: 350ml",
        },
      ],
      inspected_images: [
        {
          relative_path: "img-1",
          role: "main",
          purpose: "Hero front angle",
        },
      ],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const completion = await completeJob(op.client, job.id, validDraft);
    expect(completion.job.status).toBe("completed");
    expect(completion.job.finished_at).toBeTruthy();
    expect(completion.draft.version).toBe(1);
    expect(completion.draft.title).toBe(validDraft.listing.title);
    expect(completion.draft.review_status).toBe("needs_review");

    // 7. Verify listing drafts query
    const drafts = await getListingDrafts(op.client, workspaceId, product.id);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].version).toBe(1);

    // 8. Targeted tweak: create a tweak job targeting only the title
    const tweakJob = await enqueueCopywritingJob(op.client, workspaceId, {
      productId: product.id,
      kind: "copywriting.tweak",
      parentDraftId: completion.draft.id,
      targetFields: ["title"],
      instruction: "Lead with Artisan Stoneware instead of Rustic",
    });

    const claimedTweak = await claimNextJob(op.client, workspaceId);
    expect(claimedTweak?.id).toBe(tweakJob.id);

    // Complete tweak draft proposing new title
    const tweakDraft: CopywritingResultDraftV1 = {
      listing: {
        title: "Artisan Stoneware Ceramic Coffee Mug, 350ml Matte Cup",
        description: "", // empty, should be preserved from parent draft!
        tags: [],
        category: "",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const tweakCompletion = await completeJob(op.client, tweakJob.id, tweakDraft);
    expect(tweakCompletion.draft.version).toBe(2);
    expect(tweakCompletion.draft.parent_draft_id).toBe(completion.draft.id);
    expect(tweakCompletion.draft.title).toBe(
      "Artisan Stoneware Ceramic Coffee Mug, 350ml Matte Cup"
    );
    // Preserved unchanged description and evidence from parent version 1:
    expect(tweakCompletion.draft.description).toBe(completion.draft.description);
    expect(tweakCompletion.draft.tags).toEqual(completion.draft.tags);
    expect(tweakCompletion.draft.category).toBe(completion.draft.category);
    expect(tweakCompletion.draft.evidence).toHaveLength(1);

    // 9. Approve draft
    const approved = await approveDraft(
      op.client,
      workspaceId,
      tweakCompletion.draft.id,
      "Approved for Etsy export"
    );
    expect(approved.review_status).toBe("approved");
    expect(approved.review_note).toBe("Approved for Etsy export");
  });

  it("handles direct_api mode: executes vision copywriting, deducts usage-based credits, and saves completed draft", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    // Grant credits to zero-start workspace
    await adminClient().rpc("admin_adjust_credits", {
      p_workspace_id: workspaceId,
      p_credits_delta: 100,
      p_reason: "Integration test grant",
      p_admin_email: "admin@studio.local",
    });

    // Set workspace to direct_api mode
    await setCopywritingMode(op.client, workspaceId, "direct_api");

    const ingest = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.us/item/1005007788991122.html",
      sourceProductId: "1005007788991122",
      title: "Boho Woven Wall Hanging Macrame Tapestry",
      supplierPrice: "$8.00",
      quotationPrice: "$38.00",
      specs: { Material: "100% Cotton", Technique: "Handwoven" },
      descriptionText: "Beautiful natural macrame wall hanging tapestry.",
      mainImages: ["https://ae01.alicdn.com/kf/Smacrame1.jpg"],
      descriptionImages: ["https://ae01.alicdn.com/kf/Smacrame2.jpg"],
    });

    const initialWallet = await getWallet(op.client, workspaceId);

    // Enqueue job in direct_api mode
    const job = await enqueueCopywritingJob(op.client, workspaceId, {
      productId: ingest.product.id,
      kind: "copywriting.create",
      instruction: "Write warm bohemian home decor copy",
    });

    // In direct_api mode, enqueue executes and completes the job immediately
    expect(job.status).toBe("completed");

    // Check listing draft was created
    const drafts = await getListingDrafts(op.client, workspaceId, ingest.product.id);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].version).toBe(1);
    expect(drafts[0].title.length).toBeGreaterThan(0);
    expect(drafts[0].title.length).toBeLessThanOrEqual(140);
    expect(drafts[0].tags.length).toBeGreaterThanOrEqual(1);
    expect(drafts[0].tags.length).toBeLessThanOrEqual(13);

    // Verify usage-based credits were deducted from wallet
    const updatedWallet = await getWallet(op.client, workspaceId);
    expect(
      initialWallet.topup_credits_balance - updatedWallet.topup_credits_balance
    ).toBeGreaterThanOrEqual(1);
  });

  it("blocks direct_api mode with InsufficientCreditsError when wallet has 0 credits even if BILLING_ENABLED is false", async () => {
    delete process.env.BILLING_ENABLED;
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    await setCopywritingMode(op.client, workspaceId, "direct_api");

    const ingest = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.us/item/1005007788991133.html",
      sourceProductId: "1005007788991133",
      title: "Boho Woven Wall Hanging Macrame Tapestry Free Mode",
      mainImages: ["https://ae01.alicdn.com/kf/Smacrame1.jpg"],
    });

    await expect(
      enqueueCopywritingJob(op.client, workspaceId, {
        productId: ingest.product.id,
        kind: "copywriting.create",
        instruction: "Write warm bohemian home decor copy",
      })
    ).rejects.toThrow(/insufficient credits/i);

    const walletAfter = await getWallet(op.client, workspaceId);
    expect(walletAfter.monthly_credits_remaining).toBe(0);
    expect(walletAfter.topup_credits_balance).toBe(0);
  });

  it("resets built records (drafts, jobs, scenes, prompt packs) while preserving source_products and photos", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const ingest = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      sourceUrl: "https://www.aliexpress.us/item/1005009911223344.html",
      sourceProductId: "1005009911223344",
      title: "Handcrafted Brass Candle Holder",
      mainImages: ["https://ae01.alicdn.com/kf/Sbrass1.jpg"],
    });
    const product = ingest.product;

    // Create a job & complete it to create a listing_draft
    const job = await enqueueCopywritingJob(op.client, workspaceId, {
      productId: product.id,
      kind: "copywriting.create",
    });
    await claimNextJob(op.client, workspaceId);
    const { draft } = await completeJob(op.client, job.id, {
      listing: {
        title: "Handcrafted Brass Candle Holder, Vintage Taper Stand",
        description: "Warm vintage brass candle holder for dining tables.\n\n- Material: Solid brass",
        tags: ["brass candle holder", "taper candle stand", "vintage home decor"],
        category: "Home & Living > Home Decor > Candles & Holders",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    });
    await approveDraft(op.client, workspaceId, draft.id, "Approved");

    // Seed two scene_variants with stored objects and mark edited_photos_ready / last_synced_at
    const storage = new MemoryStorageService();
    setStorageServiceForTesting(storage);
    const sceneKeys = [1, 2].map(
      (n) => `workspaces/${workspaceId}/products/${product.id}/scenes/seed-${n}.jpg`
    );
    for (const key of sceneKeys) {
      await storage.upload({ key, body: Buffer.from("scene"), contentType: "image/jpeg" });
      await adminClient().from("scene_variants").insert({
        product_id: product.id,
        workspace_id: workspaceId,
        provider: "openai-gpt-image",
        model_id: "gpt-image-1",
        r2_key: key,
        public_url: `https://example.com/${key}`,
      });
    }
    await adminClient().from("scene_prompt_packs").insert({
      product_id: product.id,
      workspace_id: workspaceId,
      flow_prompt: "Brass candle holder on a walnut dining table",
    });
    await adminClient()
      .from("source_products")
      .update({
        edited_photos_ready: true,
        last_synced_at: new Date().toISOString(),
      })
      .eq("id", product.id);

    // Reset built records
    let result;
    try {
      result = await resetBuiltRecords(op.client, workspaceId, {
        productIds: [product.id],
      });
    } finally {
      setStorageServiceForTesting(null);
    }

    expect(result).toEqual({
      resetProductCount: 1,
      deletedDrafts: 1,
      deletedJobs: 1,
      deletedScenes: 2,
      deletedPromptPacks: 1,
      deletedSceneObjects: 2,
    });
    for (const key of sceneKeys) {
      await expect(storage.download(key)).rejects.toThrow();
    }

    const { data: packsAfter } = await adminClient()
      .from("scene_prompt_packs")
      .select("id")
      .eq("product_id", product.id);
    expect(packsAfter).toHaveLength(0);

    // Verify drafts, jobs, and scenes are removed
    const draftsAfter = await getListingDrafts(op.client, workspaceId, product.id);
    expect(draftsAfter).toHaveLength(0);

    const { data: jobsAfter } = await adminClient()
      .from("jobs")
      .select("id")
      .eq("product_id", product.id);
    expect(jobsAfter).toHaveLength(0);

    const { data: scenesAfter } = await adminClient()
      .from("scene_variants")
      .select("id")
      .eq("product_id", product.id);
    expect(scenesAfter).toHaveLength(0);

    // Verify source_products row & product_images are preserved and reset
    const { data: productAfter } = await adminClient()
      .from("source_products")
      .select("id, status, edited_photos_ready, last_synced_at")
      .eq("id", product.id)
      .single();
    expect(productAfter).not.toBeNull();
    expect(productAfter?.status).toBe("draft");
    expect(productAfter?.edited_photos_ready).toBe(false);
    expect(productAfter?.last_synced_at).toBeNull();

    const { data: imagesAfter } = await adminClient()
      .from("product_images")
      .select("id")
      .eq("product_id", product.id);
    expect(imagesAfter).toHaveLength(1);
  });
});
