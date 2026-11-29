import crypto from "node:crypto";
import type { Db } from "./errors";
import { NotFoundError, ValidationError } from "./errors";
import {
  InsufficientCreditsError,
  releaseReservation,
  reserveCredits,
  settleReservation,
} from "./credit-wallet-service";
import {
  getImageProvider,
  SCENE_PRESETS,
  PROVIDER_UNIT_COSTS,
  type ImageProviderId,
  type GeneratedVariantResult,
} from "./image-provider-adapter";
import { getStorageService } from "./storage-service";
import { fetchImageBuffer } from "@/lib/image-fetch";
import { estimateSceneCredits } from "@/lib/ai-usage-pricing";
import {
  sanitizeImageBuffer,
  type ScrubAudit,
} from "./image-metadata-scrubber";

export { InsufficientCreditsError };

export interface SceneVariantRecord {
  id: string;
  product_id: string;
  workspace_id: string;
  source_image_id: string | null;
  provider: ImageProviderId;
  model_id: string;
  preset_key: string | null;
  prompt: string;
  strict_product_lock: boolean;
  r2_key: string;
  public_url: string;
  width: number;
  height: number;
  format: "jpeg" | "png" | "webp";
  scrub_audit: ScrubAudit;
  approved: boolean;
  created_at: string;
}

export interface GenerateSceneRequest {
  workspaceId: string;
  productId: string;
  referenceImageId?: string | null;
  provider?: ImageProviderId;
  presetKey?: string | null;
  customPrompt?: string | null;
  strictProductLock?: boolean;
  count?: number; // 1..4
}

export interface SetApprovalParams {
  workspaceId: string;
  productId: string;
  variantId: string;
  approved: boolean;
}

/**
 * Generates 1–4 AI scene variants for a source product:
 * 1. Resolves reference image from product_images.
 * 2. Fetches the image buffer into memory.
 * 3. Reserves count x provider unit cost in credits (402 when the unreserved balance is short).
 * 4. Calls the ImageProviderAdapter (OpenAI gpt-image-1.5, Google NanoBanana, or Fake), then
 *    settles the reservation for the scenes actually generated (0 on provider error).
 * 5. Runs Strict Product Lock compositing if requested.
 * 6. Mandatory metadata scrub via sanitizeImageBuffer (0 EXIF / 0 C2PA).
 * 7. Uploads to Cloudflare R2 and persists to scene_variants table.
 */
export async function generateScenesForProduct(
  db: Db,
  params: GenerateSceneRequest
): Promise<SceneVariantRecord[]> {
  const { workspaceId, productId } = params;
  const provider: ImageProviderId = params.provider || "openai-gpt-image";
  const count = Math.min(Math.max(params.count ?? 1, 1), 4);
  const strictLock = Boolean(params.strictProductLock);

  // 1. Verify product
  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select("id, reference_image_id")
    .eq("id", productId)
    .eq("workspace_id", workspaceId)
    .single();

  if (prodErr || !product) {
    throw new NotFoundError("Product");
  }

  // 2. Resolve reference image
  let imageQuery = db
    .from("product_images")
    .select("id, role, storage_kind, remote_url, r2_key")
    .eq("product_id", productId)
    .eq("workspace_id", workspaceId);

  if (params.referenceImageId) {
    imageQuery = imageQuery.eq("id", params.referenceImageId);
  } else if (product.reference_image_id) {
    imageQuery = imageQuery.eq("id", product.reference_image_id);
  }

  const { data: candidateImages, error: imgErr } = await imageQuery;
  if (imgErr || !candidateImages || candidateImages.length === 0) {
    // Fallback: fetch any image for the product
    const { data: anyImages } = await db
      .from("product_images")
      .select("id, role, storage_kind, remote_url, r2_key")
      .eq("product_id", productId)
      .eq("workspace_id", workspaceId)
      .order("sort_index", { ascending: true })
      .limit(1);

    if (!anyImages || anyImages.length === 0) {
      throw new ValidationError("No product images available for scene generation");
    }
    candidateImages?.push(anyImages[0]);
  }

  const refImage = candidateImages?.[0];
  if (!refImage) {
    throw new ValidationError("Reference product image could not be resolved");
  }

  // 3. Fetch reference image buffer into memory
  const { buffer: refBuffer, contentType: refContentType } = await fetchImageBuffer({
    storageKind: refImage.storage_kind,
    remoteUrl: refImage.remote_url,
    r2Key: refImage.r2_key,
  });

  // 4. Construct prompt
  let prompt = "";
  if (params.presetKey && SCENE_PRESETS[params.presetKey]) {
    const preset = SCENE_PRESETS[params.presetKey];
    prompt = params.customPrompt
      ? `${preset.prompt}. ${params.customPrompt}`
      : preset.prompt;
  } else if (params.customPrompt) {
    prompt = params.customPrompt;
  } else {
    prompt = SCENE_PRESETS.marble_wood_hero.prompt;
  }

  // 5. Reserve the estimated cost (count x provider unit cost) before the paid call.
  //    Throws InsufficientCreditsError when the unreserved balance is too small.
  const reservationId = await reserveCredits(db, workspaceId, {
    credits: estimateSceneCredits(count, provider),
    actionType: "scene_generation",
  });

  // 6. Call provider adapter (if this fails, the reservation is released at 0 credits)
  let generatedVariants: GeneratedVariantResult[];
  try {
    const adapter = getImageProvider(provider);
    generatedVariants = await adapter.generateSceneVariants({
      provider,
      prompt,
      referenceImage: refBuffer,
      referenceMimeType: refContentType,
      presetKey: params.presetKey ?? null,
      strictProductLock: strictLock,
      count,
    });
  } catch (err) {
    await releaseReservation(db, reservationId);
    throw err;
  }

  // 6b. Settle the reservation for the scenes actually generated
  const unitCost = PROVIDER_UNIT_COSTS[provider] ?? 0.041;
  const estimatedUsdCost = generatedVariants.length * unitCost;

  await settleReservation(db, reservationId, {
    actualCredits: estimateSceneCredits(generatedVariants.length, provider),
    provider,
    productId,
    estimatedUsdCost,
    metadata: {
      preset_key: params.presetKey ?? null,
      strict_product_lock: strictLock,
      count: generatedVariants.length,
    },
  });

  // 7. Scrub metadata and upload each variant to Cloudflare R2
  const storage = getStorageService();
  const savedVariants: SceneVariantRecord[] = [];

  for (const gen of generatedVariants) {
    const variantId = crypto.randomUUID();

    // Mandatory metadata scrubbing: re-encoded raw pixel buffer
    const sanitized = await sanitizeImageBuffer(gen.buffer, {
      format: "jpeg",
      quality: 95,
    });

    const r2Key = `workspaces/${workspaceId}/products/${productId}/scenes/${variantId}.jpg`;

    const uploadRes = await storage.upload({
      key: r2Key,
      body: sanitized.sanitized_buffer,
      contentType: "image/jpeg",
    });

    const record = {
      id: variantId,
      product_id: productId,
      workspace_id: workspaceId,
      source_image_id: refImage.id,
      provider,
      model_id: gen.modelId,
      preset_key: params.presetKey ?? null,
      prompt,
      strict_product_lock: strictLock,
      r2_key: r2Key,
      public_url: uploadRes.publicUrl,
      width: sanitized.audit.width || 1024,
      height: sanitized.audit.height || 1024,
      format: "jpeg" as const,
      scrub_audit: sanitized.audit,
      approved: false,
    };

    const { data: inserted, error: insertErr } = await db
      .from("scene_variants")
      .insert(record)
      .select("*")
      .single();

    if (insertErr || !inserted) {
      throw new Error(`Failed to persist scene variant: ${insertErr?.message}`);
    }

    savedVariants.push(inserted as SceneVariantRecord);
  }

  return savedVariants;
}

/**
 * Lists scene variants for a product.
 */
export async function listSceneVariants(
  db: Db,
  workspaceId: string,
  productId: string
): Promise<SceneVariantRecord[]> {
  const { data, error } = await db
    .from("scene_variants")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to list scene variants: ${error.message}`);
  }

  return (data || []) as SceneVariantRecord[];
}

/**
 * Toggles or sets variant approval. Also synchronizes `source_products.edited_photos_ready`.
 */
export async function setVariantApproval(
  db: Db,
  params: SetApprovalParams
): Promise<SceneVariantRecord> {
  const { workspaceId, productId, variantId, approved } = params;

  const { data: updated, error } = await db
    .from("scene_variants")
    .update({ approved })
    .eq("id", variantId)
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .select("*")
    .single();

  if (error || !updated) {
    throw new NotFoundError("SceneVariant");
  }

  // Update source_products.edited_photos_ready based on whether at least 1 approved variant exists
  const { count } = await db
    .from("scene_variants")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .eq("approved", true);

  const editedPhotosReady = (count ?? 0) > 0;
  await db
    .from("source_products")
    .update({ edited_photos_ready: editedPhotosReady })
    .eq("id", productId)
    .eq("workspace_id", workspaceId);

  return updated as SceneVariantRecord;
}

/**
 * Deletes a scene variant from R2 storage and database, updating product readiness.
 */
export async function deleteSceneVariant(
  db: Db,
  workspaceId: string,
  productId: string,
  variantId: string
): Promise<void> {
  const { data: variant, error } = await db
    .from("scene_variants")
    .select("r2_key")
    .eq("id", variantId)
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .single();

  if (error || !variant) {
    throw new NotFoundError("SceneVariant");
  }

  // 1. Delete from storage
  const storage = getStorageService();
  try {
    await storage.delete(variant.r2_key);
  } catch {
    // Non-fatal if already deleted
  }

  // 2. Delete from database
  await db
    .from("scene_variants")
    .delete()
    .eq("id", variantId)
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId);

  // 3. Update source_products.edited_photos_ready
  const { count } = await db
    .from("scene_variants")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .eq("approved", true);

  const editedPhotosReady = (count ?? 0) > 0;
  await db
    .from("source_products")
    .update({ edited_photos_ready: editedPhotosReady })
    .eq("id", productId)
    .eq("workspace_id", workspaceId);
}
