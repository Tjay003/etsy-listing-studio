import crypto from "node:crypto";
import type { Db } from "./errors";
import type { Json } from "@/lib/database.types";
import { NotFoundError, ValidationError } from "./errors";
import {
  getCreditSettlementDb,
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
import { buildCloudScenePrompt } from "@/lib/scene-flow-agent";
import type { ScenePromptAnalysis } from "@/lib/domain/contracts";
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
  position: number | null;
  alt_text: string | null;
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
 * 4. Calls the ImageProviderAdapter (OpenAI gpt-image-1.5, Google NanoBanana, or Fake).
 * 5. Mandatory metadata scrub via sanitizeImageBuffer (0 EXIF / 0 C2PA).
 * 6. Uploads to Cloudflare R2 and persists to scene_variants table.
 * 7. Settles the reservation for the scenes actually saved (a variant whose
 *    upload or insert fails is skipped). If nothing is saved the reservation is
 *    released at 0; a settlement failure is only logged.
 */
export async function generateScenesForProduct(
  db: Db,
  params: GenerateSceneRequest
): Promise<GenerateScenesResult> {
  const { workspaceId, productId } = params;
  const provider: ImageProviderId = params.provider || "openai-gpt-image";
  if (!Object.hasOwn(PROVIDER_UNIT_COSTS, provider)) {
    throw new ValidationError(`Unknown image provider: ${String(provider)}`);
  }
  const count = Number.isInteger(params.count)
    ? Math.min(Math.max(params.count as number, 1), 4)
    : 1;
  const strictLock = Boolean(params.strictProductLock);

  // 1. Verify product
  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select("id, title, reference_image_id")
    .eq("id", productId)
    .eq("workspace_id", workspaceId)
    .single();

  if (prodErr || !product) {
    throw new NotFoundError("Product");
  }

  // 2. Best-effort load latest Scene Prompt Pack for multi-angle identity & analysis
  let latestPack: {
    analysis: ScenePromptAnalysis | null;
    flow_reference_image_id: string | null;
    prompts: Array<{ referenceImageId?: string | null }>;
  } | null = null;
  try {
    const { data: packRow } = await db
      .from("scene_prompt_packs")
      .select("analysis, flow_reference_image_id, prompts")
      .eq("product_id", productId)
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (packRow) {
      latestPack = {
        analysis: (packRow.analysis as ScenePromptAnalysis | null) ?? null,
        flow_reference_image_id: (packRow.flow_reference_image_id as string | null) ?? null,
        prompts: Array.isArray(packRow.prompts)
          ? (packRow.prompts as Array<{ referenceImageId?: string | null }>)
          : [],
      };
    }
  } catch {
    // Non-fatal if scene_prompt_packs is unavailable
  }

  // 3. Resolve primary + up to 2 secondary reference angles (Flow-Agent style)
  const { data: allImages, error: imgErr } = await db
    .from("product_images")
    .select("id, role, storage_kind, remote_url, r2_key, sort_index")
    .eq("product_id", productId)
    .eq("workspace_id", workspaceId)
    .order("sort_index", { ascending: true });

  if (imgErr || !allImages || allImages.length === 0) {
    throw new ValidationError("No product images available for scene generation");
  }

  const imagesById = new Map(allImages.map((img) => [img.id as string, img]));
  const preferredPrimaryId =
    params.referenceImageId ||
    latestPack?.flow_reference_image_id ||
    product.reference_image_id;
  const refImage =
    (preferredPrimaryId ? imagesById.get(preferredPrimaryId) : undefined) || allImages[0];

  if (!refImage) {
    throw new ValidationError("Reference product image could not be resolved");
  }

  const secondaryRefs: typeof allImages = [];
  const seenRefIds = new Set<string>([refImage.id]);
  const pushSecondaryIfUsable = (candidateId: string | null | undefined) => {
    if (!candidateId || seenRefIds.has(candidateId) || secondaryRefs.length >= 2) return;
    const candidate = imagesById.get(candidateId);
    if (!candidate) return;
    seenRefIds.add(candidateId);
    secondaryRefs.push(candidate);
  };

  for (const item of latestPack?.prompts ?? []) {
    pushSecondaryIfUsable(item.referenceImageId);
  }
  for (const img of allImages) {
    if (img.role === "main" || img.role === "variation") {
      pushSecondaryIfUsable(img.id);
    }
  }
  for (const img of allImages) {
    pushSecondaryIfUsable(img.id);
  }

  // 4. Fetch primary reference image buffer + up to 2 secondary angles
  const { buffer: refBuffer, contentType: refContentType } = await fetchImageBuffer({
    storageKind: refImage.storage_kind,
    remoteUrl: refImage.remote_url,
    r2Key: refImage.r2_key,
    workspaceId,
  });

  const additionalReferenceImages: Array<{ buffer: Buffer; mimeType?: string }> = [];
  for (const sec of secondaryRefs) {
    try {
      const fetched = await fetchImageBuffer({
        storageKind: sec.storage_kind,
        remoteUrl: sec.remote_url,
        r2Key: sec.r2_key,
        workspaceId,
      });
      additionalReferenceImages.push({
        buffer: fetched.buffer,
        mimeType: fetched.contentType,
      });
    } catch {
      // Non-fatal if a secondary angle fails to download
    }
  }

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

  const providerPrompt = buildCloudScenePrompt({
    shotPrompt: prompt,
    productTitle: (product.title as string | null) ?? null,
    analysis: latestPack?.analysis ?? null,
    referenceCount: 1 + additionalReferenceImages.length,
  });

  // 6. Call provider adapter (if this fails, the reservation is released at 0 credits)
  let generatedVariants: GeneratedVariantResult[];
  let savedVariants: SceneVariantRecord[];
  try {
    const adapter = getImageProvider(provider);
    generatedVariants = await adapter.generateSceneVariants({
      provider,
      prompt: providerPrompt,
      referenceImage: refBuffer,
      referenceMimeType: refContentType,
      additionalReferenceImages,
      presetKey: params.presetKey ?? null,
      strictProductLock: strictLock,
      count,
    });

    // 7. Scrub metadata, upload and persist each variant
    savedVariants = await saveGeneratedVariants(db, generatedVariants, {
      workspaceId,
      productId,
      sourceImageId: refImage.id,
      provider,
      presetKey: params.presetKey ?? null,
      prompt,
      strictLock,
    });
  } catch (err) {
    await releaseReservation(reservationId);
    throw err;
  }

  // 8. The scenes are saved: settle the reservation for the scenes actually saved.
  //    A settlement failure must not discard paid images; the hold lapses in 10 minutes.
  const unitCost = PROVIDER_UNIT_COSTS[provider];
  let creditsDeducted = 0;
  try {
    const settled = await settleReservation(getCreditSettlementDb(), reservationId, {
      actualCredits: estimateSceneCredits(savedVariants.length, provider),
      provider,
      productId,
      estimatedUsdCost: savedVariants.length * unitCost,
      metadata: {
        preset_key: params.presetKey ?? null,
        strict_product_lock: strictLock,
        count: savedVariants.length,
        generated: generatedVariants.length,
      },
    });
    creditsDeducted = settled.actual_deducted;
  } catch (settleErr) {
    console.error(
      `[scenes] credit settlement failed for reservation ${reservationId} (product ${productId}):`,
      settleErr
    );
  }

  return { variants: savedVariants, creditsDeducted };
}

export interface GenerateScenesResult {
  variants: SceneVariantRecord[];
  /** Credits the settlement RPC actually charged (0 if settlement failed). */
  creditsDeducted: number;
}

interface SaveVariantMeta {
  workspaceId: string;
  productId: string;
  sourceImageId: string;
  provider: ImageProviderId;
  presetKey: string | null;
  prompt: string;
  strictLock: boolean;
}

async function saveGeneratedVariants(
  db: Db,
  generatedVariants: GeneratedVariantResult[],
  meta: SaveVariantMeta
): Promise<SceneVariantRecord[]> {
  const savedVariants: SceneVariantRecord[] = [];
  let firstError: unknown = null;

  // Save each variant on its own so one failed upload doesn't discard the
  // others; the caller charges only for what was saved.
  for (const gen of generatedVariants) {
    try {
      savedVariants.push(await saveGeneratedVariant(db, gen, meta));
    } catch (err) {
      firstError ??= err;
      console.error(`[scenes] failed to save a variant for product ${meta.productId}:`, err);
    }
  }

  if (savedVariants.length === 0 && firstError) throw firstError;
  return savedVariants;
}

async function saveGeneratedVariant(
  db: Db,
  gen: GeneratedVariantResult,
  meta: SaveVariantMeta
): Promise<SceneVariantRecord> {
  const storage = getStorageService();
  const variantId = crypto.randomUUID();

  // Mandatory metadata scrubbing: re-encoded raw pixel buffer
  const sanitized = await sanitizeImageBuffer(gen.buffer, {
    format: "jpeg",
    quality: 95,
  });

  const r2Key = `workspaces/${meta.workspaceId}/products/${meta.productId}/scenes/${variantId}.jpg`;

  const uploadRes = await storage.upload({
    key: r2Key,
    body: sanitized.sanitized_buffer,
    contentType: "image/jpeg",
  });

  const record = {
    id: variantId,
    product_id: meta.productId,
    workspace_id: meta.workspaceId,
    source_image_id: meta.sourceImageId,
    provider: meta.provider,
    model_id: gen.modelId,
    preset_key: meta.presetKey,
    prompt: meta.prompt,
    strict_product_lock: meta.strictLock,
    r2_key: r2Key,
    public_url: uploadRes.publicUrl,
    width: sanitized.audit.width || 1024,
    height: sanitized.audit.height || 1024,
    format: "jpeg" as const,
    scrub_audit: sanitized.audit as unknown as NonNullable<Json>,
    approved: false,
  };

  const { data: inserted, error: insertErr } = await db
    .from("scene_variants")
    .insert(record)
    .select("*")
    .single();

  if (insertErr || !inserted) {
    await storage.delete(r2Key).catch(() => {});
    throw new Error(`Failed to persist scene variant: ${insertErr?.message}`);
  }

  return inserted as unknown as SceneVariantRecord;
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

  return (data || []) as unknown as SceneVariantRecord[];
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

  return updated as unknown as SceneVariantRecord;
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
