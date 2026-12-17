import {
  fenceSiblingData,
  fenceSupplierData,
  sanitizeUntrusted,
  SUPPLIER_DESCRIPTION_MAX,
  SUPPLIER_TITLE_MAX,
} from "@/lib/cli-sandbox";
import crypto from "node:crypto";
import JSZip from "jszip";
import type { Db } from "./errors";
import type { Json } from "@/lib/database.types";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import type { JobRecord } from "./copywriting-service";
import {
  getCreditSettlementDb,
  releaseReservation,
  reserveCredits,
  settleReservation,
} from "./credit-wallet-service";
import {
  calculateTokenUsdCost,
  estimateCloudScenePromptCallCredits,
  getGeminiScenePromptModel,
  usdToCredits,
} from "@/lib/ai-usage-pricing";
import { prepareEvidenceSheet, type EvidenceSheetResult } from "./evidence-sheet";
import { sanitizeImageBuffer } from "./image-metadata-scrubber";
import { assignMissingGalleryPositions, type SceneVariantRecord } from "./scene-generation-service";
import { getStorageService } from "./storage-service";
import { providerDeadline } from "@/lib/provider-timeout";
import { fetchImageBuffer } from "@/lib/image-fetch";
import {
  ScenePromptOutputSchema,
  type ScenePromptOutput,
  type ScenePromptPackItem,
  type ScenePromptPackPayload,
} from "@/lib/domain/contracts";
import {
  buildFlowAgentBrief,
  type PromptPackExportMode,
} from "@/lib/scene-flow-agent";
import {
  resolveEffectiveSceneSlots,
  type SceneSlotConfig,
} from "@/lib/scene-blueprint";
import {
  loadSiblingDifferentiationContext,
  MAX_SIBLING_SHOPS,
  type SiblingDifferentiationContext,
  type SiblingSceneContext,
} from "./sibling-context-service";

export interface PromptPackImageSource {
  id: string;
  storage_kind?: "remote_cdn" | "r2" | string;
  remote_url?: string | null;
  r2_key?: string | null;
}

export interface BatchSceneUploadFile {
  buffer: Buffer;
  filename?: string;
  sourceImageId?: string | null;
}

export async function enqueueScenePromptsJob(
  db: Db,
  workspaceId: string,
  productId: string
): Promise<JobRecord> {
  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .maybeSingle();

  if (prodErr || !product) {
    throw new NotFoundError("Product");
  }

  const now = new Date().toISOString();
  const { data: job, error: jobErr } = await db
    .from("jobs")
    .insert({
      workspace_id: workspaceId,
      product_id: productId,
      kind: "scene.prompts",
      status: "queued",
      instruction: null,
      target_fields: [],
      parent_draft_id: null,
      progress_stage: "queued",
      progress_percent: 0,
      progress_message: "Waiting for I2I prompt analysis.",
      created_at: now,
      updated_at: now,
    })
    .select()
    .single();

  if (jobErr || !job) {
    throw new Error(`Failed to enqueue scene.prompts job: ${jobErr?.message}`);
  }

  return job as JobRecord;
}

export async function getLatestScenePromptPack(
  db: Db,
  workspaceId: string,
  productId: string
): Promise<ScenePromptPackPayload | null> {
  const { data, error } = await db
    .from("scene_prompt_packs")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load scene prompt pack: ${error.message}`);
  }

  return (data as ScenePromptPackPayload | null) ?? null;
}

export async function saveScenePromptPack(
  db: Db,
  params: {
    workspaceId: string;
    productId: string;
    jobId?: string | null;
    analysis?: ScenePromptOutput["analysis"] | null;
    flowPrompt: string;
    flowReferenceImageId: string | null;
    prompts: ScenePromptPackItem[];
  }
): Promise<ScenePromptPackPayload> {
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("scene_prompt_packs")
    .insert({
      workspace_id: params.workspaceId,
      product_id: params.productId,
      job_id: params.jobId ?? null,
      analysis: params.analysis ?? null,
      flow_prompt: params.flowPrompt,
      flow_reference_image_id: params.flowReferenceImageId,
      prompts: params.prompts as unknown as NonNullable<Json>,
      created_at: now,
      updated_at: now,
    })
    .select()
    .single();

  if (error || !data) {
    throw new Error(`Failed to save scene prompt pack: ${error?.message}`);
  }

  return data as unknown as ScenePromptPackPayload;
}

export interface ScenePromptJobResult {
  analysis?: ScenePromptOutput["analysis"] | null;
  flowPrompt: string;
  flowReferenceImageId: string | null;
  prompts: ScenePromptPackItem[];
}

/**
 * Saves a worker's scene prompt pack and marks its `scene.prompts` job
 * completed in one transaction (`complete_scene_prompt_job` RPC). A job that
 * is already completed returns its saved pack (idempotent retry); any other
 * non-processing status is a ConflictError.
 */
export async function completeScenePromptJob(
  db: Db,
  jobId: string,
  result: ScenePromptJobResult,
  progressMessage = "I2I prompt pack saved."
): Promise<{ pack: ScenePromptPackPayload; job: JobRecord }> {
  const { data, error } = await db.rpc("complete_scene_prompt_job", {
    p_job_id: jobId,
    p_pack: {
      analysis: result.analysis ?? null,
      flow_prompt: result.flowPrompt,
      flow_reference_image_id: result.flowReferenceImageId,
      prompts: result.prompts,
    } as unknown as Json,
    p_progress_message: progressMessage,
  });

  if (error) {
    if (error.code === "P0002") throw new NotFoundError("Job");
    throw new Error(`Failed to save scene prompt pack: ${error.message}`);
  }

  const outcome = data as {
    outcome: "completed" | "already_completed" | "conflict";
    status: string;
    pack: ScenePromptPackPayload | null;
    job: JobRecord;
  } | null;
  if (!outcome) throw new Error("Failed to save scene prompt pack: empty response.");
  if (outcome.outcome === "conflict") {
    throw new ConflictError(`Job is ${outcome.status}; only a processing job can be completed.`);
  }
  if (!outcome.pack) {
    throw new ConflictError("Job is completed but has no scene prompt pack.");
  }
  return { pack: outcome.pack, job: outcome.job };
}

export async function updateScenePromptPackSelections(
  db: Db,
  workspaceId: string,
  productId: string,
  packId: string,
  updates: {
    flowReferenceImageId?: string | null;
    promptSelections?: Array<{
      id: string;
      referenceImageId?: string | null;
      prompt?: string;
    }>;
  }
): Promise<ScenePromptPackPayload> {
  const { data: existing, error: loadErr } = await db
    .from("scene_prompt_packs")
    .select("*")
    .eq("id", packId)
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .maybeSingle();

  if (loadErr || !existing) {
    throw new NotFoundError("Scene prompt pack");
  }

  const currentPack = existing as unknown as ScenePromptPackPayload;
  const nextFlowRefId =
    updates.flowReferenceImageId !== undefined
      ? updates.flowReferenceImageId
      : currentPack.flow_reference_image_id;

  let nextPrompts = Array.isArray(currentPack.prompts) ? [...currentPack.prompts] : [];
  if (updates.promptSelections && updates.promptSelections.length > 0) {
    const selectionMap = new Map(
      updates.promptSelections.map((s) => [s.id, s])
    );
    nextPrompts = nextPrompts.map((item) => {
      const patch = selectionMap.get(item.id);
      if (!patch) return item;
      return {
        ...item,
        referenceImageId:
          patch.referenceImageId !== undefined
            ? patch.referenceImageId
            : item.referenceImageId,
        prompt:
          typeof patch.prompt === "string" && patch.prompt.trim().length > 0
            ? patch.prompt
            : item.prompt,
      };
    });
  }

  const { data: updated, error: updateErr } = await db
    .from("scene_prompt_packs")
    .update({
      flow_reference_image_id: nextFlowRefId,
      prompts: nextPrompts as unknown as NonNullable<Json>,
      updated_at: new Date().toISOString(),
    })
    .eq("id", packId)
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .select()
    .single();

  if (updateErr || !updated) {
    throw new Error(`Failed to update scene prompt pack: ${updateErr?.message}`);
  }

  return updated as unknown as ScenePromptPackPayload;
}

export function resolveTileToImageId(
  manifest: Pick<EvidenceSheetResult["manifest"], "images">,
  tileNumber: number
): string | null {
  const images = manifest?.images ?? [];
  if (images.length === 0) return null;
  const match = images.find((img) => img.position === tileNumber);
  return match ? match.id : images[0].id;
}

export function buildScenePromptPackInstruction(params: {
  productTitle: string;
  specs?: Record<string, unknown>;
  supplierDescription?: string | null;
  sceneDesignTheme?: string | null;
  brandProfile?: string | null;
  sceneSlots?: SceneSlotConfig[] | null;
  siblingScenes?: SiblingSceneContext[];
  sheetPath: string;
  tileZoomGuidance?: string;
}): string {
  const specsText =
    params.specs && Object.keys(params.specs).length > 0
      ? JSON.stringify(params.specs, null, 2)
      : "{}";
  const trimmedTheme = params.sceneDesignTheme?.trim() ?? "";
  const trimmedBrandProfile = params.brandProfile?.trim() ?? "";
  const siblingScenes = (params.siblingScenes ?? []).slice(0, MAX_SIBLING_SHOPS);
  let siblingScenesBlock = "";
  if (siblingScenes.length > 0) {
    const siblingDataLines: string[] = [];
    for (const sib of siblingScenes) {
      siblingDataLines.push(`- Sibling Shop: ${sanitizeUntrusted(sib.shopName || "Sibling Shop", 80)}`);
      if (sib.flowPromptExcerpt) {
        siblingDataLines.push(`  Flow Prompt Excerpt: ${sanitizeUntrusted(sib.flowPromptExcerpt, 220)}`);
      }
      if (sib.slotSummaries && sib.slotSummaries.length > 0) {
        const cleanSlots = sib.slotSummaries
          .slice(0, 6)
          .map((slot) => sanitizeUntrusted(slot, 110))
          .filter(Boolean);
        if (cleanSlots.length > 0) {
          siblingDataLines.push(`  Scene Slots: ${cleanSlots.join(" | ")}`);
        }
      }
    }
    siblingScenesBlock = [
      "DIFFERENTIATE FROM SIBLING SHOP SCENES (soft visual differentiation — keep target Shop Scene Design Theme and Scene Slots primary):",
      "Vary camera angles, room architecture, surfaces, lighting mood, props, and staging from the sibling shop scenes below so each storefront feels visually distinct while keeping product geometry and specs accurate.",
      fenceSiblingData(siblingDataLines.join("\n")),
    ].join("\n");
  }
  const effectiveSlots = resolveEffectiveSceneSlots(params.sceneSlots);
  const slotLines = effectiveSlots.map((slot, idx) => {
    const custom = slot.mode === "custom" ? slot.prompt.trim() : "";
    return custom
      ? `   ${idx + 1}. id="${slot.id}", label="${slot.label}" -> CUSTOM DIRECTION (adapt to this product's exact geometry & analysis): ${custom}`
      : `   ${idx + 1}. id="${slot.id}", label="${slot.label}" -> AUTO: invent a product-appropriate setting/angle matching this label and \`analysis\`.`;
  });
  const examplePrompts = effectiveSlots
    .map(
      (slot, idx) =>
        `{"id":${JSON.stringify(slot.id)},"label":${JSON.stringify(slot.label)},"prompt":"...","tileNumber":${idx + 1}}`
    )
    .join(",");

  return [
    "You are an Etsy product photography director preparing Image-to-Image (I2I) prompts for external free AI generators (Google Flow, Gemini, ChatGPT) and Cloud I2I generators.",
    `Inspect the 48-tile product contact sheet image at: ${params.sheetPath}`,
    "Each tile is labeled with a 1-based badge (#1, #2, etc.).",
    "",
    fenceSupplierData(
      [
        `Product Title: ${sanitizeUntrusted(params.productTitle, SUPPLIER_TITLE_MAX)}`,
        `Specs: ${sanitizeUntrusted(specsText, SUPPLIER_DESCRIPTION_MAX)}`,
        params.supplierDescription
          ? `Supplier Description: ${sanitizeUntrusted(params.supplierDescription, 1200)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    ),
    trimmedTheme
      ? `Shop Scene Design Theme / Inspo Baseline:\n${trimmedTheme}\nFollow this aesthetic, lighting, surface, and mood across all generated scene prompts.`
      : "",
    trimmedBrandProfile
      ? `Shop Brand Profile (Secondary Visual Context — keep Scene Design Theme and Scene Slots as primary visual directives):\n${sanitizeUntrusted(trimmedBrandProfile, 4000)}`
      : "",
    siblingScenesBlock,
    params.tileZoomGuidance ? `\n${params.tileZoomGuidance}` : "",
    "",
    "Requirements:",
    "1. First visually inspect the product across the contact sheet tiles and record `analysis`:",
    "   - `productType`: what the product actually is (materials, finish, key functional details).",
    "   - `scaleAndSetting`: real-world size/scale and where a buyer naturally uses, wears, mounts, or places it.",
    "   - `rationale`: 1-2 sentence conclusion explaining why the chosen scenes and reference tile(s) are the best fit for THIS specific product (e.g. a floor-standing table belongs beside a sofa or reading chair, NOT a flatlay; a ring belongs on a hand or vanity tray, NOT a living room floor).",
    "2. Base ALL prompts on that `analysis` conclusion (and the shop theme baseline if provided above). Even without a fixed shop theme, invent a fresh, original, usage-appropriate interior for this product (distinct room architecture, wall/floor materials, lighting, props, and camera angle) that is clearly different from any styled room background visible on the supplier contact sheet — never replicate supplier staging.",
    "3. SMART REFERENCE PICKER — Audit every contact-sheet tile BEFORE selecting `flowTileNumber` or slot `tileNumber`s:",
    "   - DISQUALIFY bad tiles: NEVER pick tiles with dimension charts, measurement arrows, spec tables, Chinese/English text overlays, promotional badges, watermarks, split-screen collages, or heavily obstructed/cropped views when clean product photos exist.",
    "   - Pick `flowTileNumber`: the single cleanest, sharpest, unobstructed full-product hero tile (front or 3/4 view showing exact silhouette, proportions, color, and finish).",
    "   - Pick complementary clean angles across \`prompts[].tileNumber\`: whenever multiple clean angles exist on the contact sheet, assign distinct clean \`tileNumber\`s across slots (e.g. front hero for Hero, 3/4 or side/full-body angle for Lifestyle/Scale, clean close-up for Detail) so downstream Flow ZIP and Cloud Multi-Ref receive up to 8 complementary clean angles.",
    "4. Write `flowPrompt`: 1-2 crisp sentences for batch I2I generation (where the tool outputs 4 separate single-image variations from one prompt). It MUST describe ONE full-frame standalone Etsy lifestyle scene tailored to `analysis` (never a numbered list of multiple scenes, never a grid, collage, or split-panel image) and explicitly instruct the model to preserve the exact product geometry, text, labels, colors, and proportions in a single full-bleed photo.",
    `5. Write \`prompts\`: an array of exactly ${effectiveSlots.length} objects (\`id\`, \`label\`, \`prompt\`, \`tileNumber\`) matching these configured Shop Scene Slots in order:`,
    ...slotLines,
    "   Each prompt must be a short, crisp natural-language I2I instruction for ONE standalone full-frame photo (no grid or collage) paired with the best matching 1-based `tileNumber` from the contact sheet, and must explicitly preserve the product's exact geometry, printed text, labels, and finish.",
    "6. Respond with ONLY a strict raw JSON object matching this exact schema (no markdown fences, no commentary):",
    `{"analysis":{"productType":"...","scaleAndSetting":"...","rationale":"..."},"flowPrompt":"...","flowTileNumber":1,"prompts":[${examplePrompts}]}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const candidates: string[] = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // try next candidate
    }
  }
  return undefined;
}

function unwrapScenePromptCandidate(initialValue: unknown): ScenePromptOutput | null {
  let value: unknown = initialValue;
  for (let depth = 0; depth < 4 && value && typeof value === "object"; depth++) {
    const obj = value as Record<string, unknown>;
    if (obj.is_error === true) {
      throw new Error(`CLI reported an error: ${String(obj.result ?? "unknown")}`);
    }
    const parsed = ScenePromptOutputSchema.safeParse(obj);
    if (parsed.success) {
      return parsed.data;
    }
    const next =
      obj.structured_output ?? obj.result ?? obj.response ?? obj.output ?? obj.text ?? obj.content;
    if (typeof next === "string") value = extractJsonObject(next);
    else if (next && typeof next === "object") value = next;
    else break;
  }
  return null;
}

export function parseScenePromptOutput(stdout: string): ScenePromptOutput {
  const direct = unwrapScenePromptCandidate(extractJsonObject(stdout));
  if (direct) return direct;

  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    const parsed = extractJsonObject(line);
    if (!parsed || typeof parsed !== "object") continue;

    const candidate = unwrapScenePromptCandidate(parsed);
    if (candidate) return candidate;

    const obj = parsed as Record<string, unknown>;
    if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
      const content = (obj.message as Record<string, unknown>).content;
      if (Array.isArray(content)) {
        for (let j = content.length - 1; j >= 0; j--) {
          const block = content[j];
          if (block && typeof block === "object") {
            const text = (block as Record<string, unknown>).text;
            if (typeof text === "string") {
              const nested = unwrapScenePromptCandidate(extractJsonObject(text));
              if (nested) return nested;
            }
          }
        }
      }
    }
  }

  throw new Error("CLI output did not contain a valid ScenePromptOutput JSON object.");
}

export async function uploadScrubbedScenesBatch(
  db: Db,
  workspaceId: string,
  productId: string,
  files: BatchSceneUploadFile[]
): Promise<SceneVariantRecord[]> {
  if (!files || files.length === 0) {
    throw new ValidationError("At least one image file is required for batch upload");
  }

  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .maybeSingle();

  if (prodErr || !product) {
    throw new NotFoundError("Product");
  }

  const storage = getStorageService();
  const savedVariants: SceneVariantRecord[] = [];
  // Drop-backs are inserted approved with no position, then numbered onto the
  // end of the Gallery Order once inserted. Studio uploads files one request
  // each, two at a time, so reading `max + 1` up front would hand both the
  // same position.
  for (const file of files) {
    const variantId = crypto.randomUUID();
    const sanitized = await sanitizeImageBuffer(file.buffer, {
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
      source_image_id: file.sourceImageId ?? null,
      provider: "google-nanobanana" as const,
      model_id: "external-i2i",
      preset_key: "external_i2i_upload",
      prompt: "External I2I batch upload",
      strict_product_lock: false,
      r2_key: r2Key,
      public_url: uploadRes.publicUrl,
      width: sanitized.audit.width || 1024,
      height: sanitized.audit.height || 1024,
      format: "jpeg" as const,
      scrub_audit: sanitized.audit as unknown as NonNullable<Json>,
      approved: true,
      position: null,
    };

    const { data: inserted, error: insertErr } = await db
      .from("scene_variants")
      .insert(record)
      .select("*")
      .single();

    if (insertErr || !inserted) {
      throw new Error(`Failed to persist uploaded scene variant: ${insertErr?.message}`);
    }

    savedVariants.push(inserted as unknown as SceneVariantRecord);
  }

  const assigned = await assignMissingGalleryPositions(db, workspaceId, productId);
  for (const variant of savedVariants) {
    const position = assigned.get(variant.id);
    if (position !== undefined) variant.position = position;
  }

  const { error: prodUpdateErr } = await db
    .from("source_products")
    .update({ edited_photos_ready: true })
    .eq("workspace_id", workspaceId)
    .eq("id", productId);

  if (prodUpdateErr) {
    throw new Error(`Failed to mark edited_photos_ready: ${prodUpdateErr.message}`);
  }

  return savedVariants;
}

function extFromContentType(contentType?: string | null): string {
  const lower = (contentType || "").toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  return "jpg";
}

function slugifyLabel(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "scene";
}

const UI_ICON_PATH_REGEX = /\/\d{1,2}x\d{1,2}\.(png|webp|avif|gif|svg)/i;

export function isUiIconUrl(url?: string | null): boolean {
  if (!url) return false;
  return UI_ICON_PATH_REGEX.test(url);
}

function isUsableRefImage(
  id: string | null | undefined,
  imagesById: Map<string, PromptPackImageSource>
): id is string {
  if (!id) return false;
  const source = imagesById.get(id);
  if (!source) return false;
  return !isUiIconUrl(source.remote_url);
}

function resolvePromptItemRefId(
  item: ScenePromptPackPayload["prompts"][number],
  imagesById: Map<string, PromptPackImageSource>,
  orderedImageIds?: string[]
): string | null {
  if (isUsableRefImage(item.referenceImageId, imagesById)) {
    return item.referenceImageId;
  }
  const tileNum = (item as { tileNumber?: unknown }).tileNumber;
  if (
    typeof tileNum === "number" &&
    Number.isInteger(tileNum) &&
    tileNum >= 1 &&
    orderedImageIds &&
    tileNum <= orderedImageIds.length
  ) {
    const mappedId = orderedImageIds[tileNum - 1];
    if (isUsableRefImage(mappedId, imagesById)) {
      return mappedId;
    }
  }
  return null;
}

function resolvePrimaryRefId(
  pack: ScenePromptPackPayload,
  imagesById: Map<string, PromptPackImageSource>,
  fallbackRefId?: string | null,
  orderedImageIds?: string[]
): string | null {
  const candidates: Array<string | null | undefined> = [
    pack.flow_reference_image_id,
    ...pack.prompts.map((p) => resolvePromptItemRefId(p, imagesById, orderedImageIds)),
    fallbackRefId,
    ...(orderedImageIds ?? []),
    ...Array.from(imagesById.keys()),
  ];
  for (const id of candidates) {
    if (isUsableRefImage(id, imagesById)) {
      return id;
    }
  }
  return null;
}

export const FLOW_ZIP_MAX_SECONDARY_REFS = 7;

function collectSecondaryRefIds(
  pack: ScenePromptPackPayload,
  imagesById: Map<string, PromptPackImageSource>,
  primaryRefId: string | null,
  limit = 2,
  orderedImageIds?: string[]
): string[] {
  const secondaryIds: string[] = [];
  for (const item of pack.prompts) {
    const refId = resolvePromptItemRefId(item, imagesById, orderedImageIds);
    if (!refId || refId === primaryRefId || secondaryIds.includes(refId)) {
      continue;
    }
    secondaryIds.push(refId);
    if (secondaryIds.length >= limit) return secondaryIds;
  }
  const fallbackPool = orderedImageIds?.length
    ? orderedImageIds
    : Array.from(imagesById.keys());
  for (const refId of fallbackPool) {
    if (
      refId === primaryRefId ||
      secondaryIds.includes(refId) ||
      !isUsableRefImage(refId, imagesById)
    ) {
      continue;
    }
    secondaryIds.push(refId);
    if (secondaryIds.length >= limit) break;
  }
  return secondaryIds;
}

export interface SlotTemplateRef {
  slotId: string;
  label: string;
  r2Key: string;
}

export function extractSlotTemplates(
  slots?: Array<{
    id?: string;
    label?: string;
    enabled?: boolean;
    templateImageKey?: string | null;
  }> | null
): SlotTemplateRef[] {
  const out: SlotTemplateRef[] = [];
  for (const s of slots ?? []) {
    if (s.enabled === false) continue;
    const key = typeof s.templateImageKey === "string" ? s.templateImageKey.trim() : "";
    if (!key) continue;
    out.push({
      slotId: String(s.id || "slot"),
      label: String(s.label || "Template"),
      r2Key: key,
    });
  }
  return out;
}

export async function buildPromptPackZip(
  pack: ScenePromptPackPayload,
  imagesById: Map<string, PromptPackImageSource>,
  mode: PromptPackExportMode,
  fetchImage: typeof fetchImageBuffer = fetchImageBuffer,
  options?: {
    productTitle?: string | null;
    fallbackReferenceImageId?: string | null;
    orderedImageIds?: string[];
    /** Workspace that owns the images; `r2` keys outside it are refused. */
    workspaceId?: string | null;
    slotTemplates?: SlotTemplateRef[];
  }
): Promise<{ zipBuffer: Buffer; filename: string }> {
  const zip = new JSZip();
  const warnings: string[] = [];

  async function tryFetchImage(
    refId: string,
    refSource: PromptPackImageSource
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    try {
      return await fetchImage({
        storageKind: refSource.storage_kind || "remote_cdn",
        remoteUrl: refSource.remote_url,
        r2Key: refSource.r2_key,
        workspaceId: options?.workspaceId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch image";
      warnings.push(
        `Could not include image ${refId} (${refSource.remote_url || refSource.r2_key || "unknown"}): ${msg}`
      );
      return null;
    }
  }

  if (mode === "flow-agent") {
    const bundledTemplates: Array<{ slotLabel: string; filename: string }> = [];
    for (const tpl of options?.slotTemplates ?? []) {
      const fetched = await tryFetchImage(`template-${tpl.slotId}`, {
        id: tpl.slotId,
        storage_kind: "r2",
        r2_key: tpl.r2Key,
      });
      if (fetched) {
        const ext = extFromContentType(fetched.contentType);
        const filename = `template-${slugifyLabel(tpl.label).slice(0, 32)}.${ext}`;
        zip.file(filename, fetched.buffer);
        bundledTemplates.push({ slotLabel: tpl.label, filename });
      }
    }

    const brief = buildFlowAgentBrief({
      productTitle: options?.productTitle,
      analysis: pack.analysis,
      prompts: pack.prompts,
      slotTemplates: bundledTemplates,
    });

    const primaryRefId = resolvePrimaryRefId(
      pack,
      imagesById,
      options?.fallbackReferenceImageId,
      options?.orderedImageIds
    );
    const primarySource = primaryRefId ? imagesById.get(primaryRefId) : undefined;
    if (primaryRefId && primarySource) {
      const fetched = await tryFetchImage(primaryRefId, primarySource);
      if (fetched) {
        const ext = extFromContentType(fetched.contentType);
        zip.file(`00-reference-main.${ext}`, fetched.buffer);
      }
    }

    // Include up to FLOW_ZIP_MAX_SECONDARY_REFS distinct secondary reference angles (8 refs total with primary)
    const secondaryIds = collectSecondaryRefIds(
      pack,
      imagesById,
      primaryRefId,
      FLOW_ZIP_MAX_SECONDARY_REFS,
      options?.orderedImageIds
    );

    for (let i = 0; i < secondaryIds.length; i += 1) {
      const refId = secondaryIds[i];
      const refSource = imagesById.get(refId);
      if (!refSource) continue;
      const fetched = await tryFetchImage(refId, refSource);
      if (fetched) {
        const ext = extFromContentType(fetched.contentType);
        zip.file(`${String(i + 1).padStart(2, "0")}-reference-angle.${ext}`, fetched.buffer);
      }
    }

    zip.file("00-all-in-one-prompt.txt", brief.allInOnePrompt);
    zip.file("01-agent-instructions.txt", brief.agentInstructions);
    zip.file("02-agent-batch-prompt.txt", brief.batchPrompt);
    zip.file("03-veo-video-prompt.txt", brief.videoPrompt);
    zip.file(
      "README-FLOW-AGENT.txt",
      [
        "Google Flow Agent Mode — 1-Paste Batch Guide",
        "============================================",
        "",
        "1. Open Google Flow: https://labs.google/fx/tools/flow and create/open a project.",
        "2. Upload 00-reference-main (and all 01..07-reference-angle images) into your project library as Ingredients.",
        "3. Fast 1-paste option: Copy & paste 00-all-in-one-prompt.txt (combines 01-agent-instructions.txt + 02-agent-batch-prompt.txt) directly into the Agent chat with your reference image(s) attached.",
        "   Or split them: paste 01-agent-instructions.txt into Agent Instructions (once per project) and 02-agent-batch-prompt.txt into the Agent chat.",
        "4. (Optional) Use your best generated Hero image as the First Frame in 'Frames to Video' with 03-veo-video-prompt.txt to render a 5s Etsy listing video.",
        "",
      ].join("\n")
    );

    if (warnings.length > 0) {
      zip.file("IMAGE_FETCH_NOTES.txt", warnings.join("\n"));
    }

    const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });
    return {
      zipBuffer,
      filename: "scene-prompts-flow-agent.zip",
    };
  }

  if (mode === "flow") {
    zip.file("prompt.txt", pack.flow_prompt);
    const refId = resolvePrimaryRefId(
      pack,
      imagesById,
      options?.fallbackReferenceImageId,
      options?.orderedImageIds
    );
    const refSource = refId ? imagesById.get(refId) : undefined;
    if (refId && refSource) {
      const fetched = await tryFetchImage(refId, refSource);
      if (fetched) {
        const ext = extFromContentType(fetched.contentType);
        zip.file(`reference.${ext}`, fetched.buffer);
      }
    }
    if (warnings.length > 0) {
      zip.file("IMAGE_FETCH_NOTES.txt", warnings.join("\n"));
    }

    const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });
    return {
      zipBuffer,
      filename: "scene-prompts-flow.zip",
    };
  }

  // Separate mode: deduplicate shared reference images
  const imageFileById = new Map<string, string>();
  let imageCounter = 0;

  for (const item of pack.prompts) {
    const refId = item.referenceImageId;
    if (!refId || imageFileById.has(refId)) continue;
    const refSource = imagesById.get(refId);
    if (!refSource) continue;

    const fetched = await tryFetchImage(refId, refSource);
    if (!fetched) continue;

    imageCounter += 1;
    const ext = extFromContentType(fetched.contentType);
    const relPath = `images/${String(imageCounter).padStart(2, "0")}-${refId}.${ext}`;
    imageFileById.set(refId, relPath);
    zip.file(relPath, fetched.buffer);
  }

  const combinedLines: string[] = [];
  pack.prompts.forEach((item, idx) => {
    const num = String(idx + 1).padStart(2, "0");
    const refPath = item.referenceImageId ? imageFileById.get(item.referenceImageId) : undefined;
    const folderName = `${num}-${slugifyLabel(item.label)}`;
    const folderContent = [
      `Scene ${idx + 1}: ${item.label}`,
      refPath ? `Reference Image: ${refPath}` : "Reference Image: (unavailable)",
      "",
      item.prompt,
      "",
    ].join("\n");

    zip.file(`${folderName}/prompt.txt`, folderContent);
    combinedLines.push(folderContent);
  });

  zip.file("prompts.txt", combinedLines.join("\n---\n\n"));
  if (warnings.length > 0) {
    zip.file("IMAGE_FETCH_NOTES.txt", warnings.join("\n"));
  }

  const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });
  return {
    zipBuffer,
    filename: "scene-prompts-separate.zip",
  };
}

export async function buildCleanScenesZip(
  db: Db,
  workspaceId: string,
  productId: string,
  fetchImage: typeof fetchImageBuffer = fetchImageBuffer
): Promise<{ zipBuffer: Buffer; filename: string }> {
  const { data: variants, error } = await db
    .from("scene_variants")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(`Failed to list scene variants: ${error.message}`);
  }

  if (!variants || variants.length === 0) {
    throw new NotFoundError("Scene variants");
  }

  const zip = new JSZip();
  for (let i = 0; i < variants.length; i += 1) {
    const variant = variants[i] as unknown as SceneVariantRecord;
    const fetched = await fetchImage({
      storageKind: variant.r2_key ? "r2" : "remote_cdn",
      r2Key: variant.r2_key,
      remoteUrl: variant.public_url,
      workspaceId,
    });
    const ext = variant.format === "png" || variant.format === "webp" ? variant.format : "jpg";
    const fileName = `scene-${String(i + 1).padStart(2, "0")}-${variant.id.slice(0, 8)}.${ext}`;
    zip.file(fileName, fetched.buffer);
  }

  const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });
  return {
    zipBuffer,
    filename: `clean-scenes-${productId.slice(0, 8)}.zip`,
  };
}

export interface BatchFlowAgentZipEntry {
  productId: string;
  itemNumber: string;
  title: string;
  fallbackReferenceImageId?: string | null;
  orderedImageIds?: string[];
  pack: ScenePromptPackPayload | null;
  imagesById: Map<string, PromptPackImageSource>;
  /** Workspace that owns the images; `r2` keys outside it are refused. */
  workspaceId?: string | null;
  slotTemplates?: SlotTemplateRef[];
}

export async function buildBatchFlowAgentZip(
  entries: BatchFlowAgentZipEntry[],
  fetchImage: typeof fetchImageBuffer = fetchImageBuffer
): Promise<{
  zipBuffer: Buffer;
  filename: string;
  includedCount: number;
  skippedItems: string[];
}> {
  const zip = new JSZip();
  const includedLines: string[] = [];
  const skippedItems: string[] = [];
  const includedItemNumbers: string[] = [];

  for (const entry of entries) {
    if (!entry.pack || !Array.isArray(entry.pack.prompts) || entry.pack.prompts.length === 0) {
      skippedItems.push(`#${entry.itemNumber} — ${entry.title}`);
      continue;
    }

    const pack = entry.pack;
    const folder = `${entry.itemNumber}-${slugifyLabel(entry.title).slice(0, 36)}`;
    const warnings: string[] = [];

    async function tryFetchBatchImage(
      refId: string,
      refSource: PromptPackImageSource
    ): Promise<{ buffer: Buffer; contentType: string } | null> {
      try {
        return await fetchImage({
          storageKind: refSource.storage_kind || "remote_cdn",
          remoteUrl: refSource.remote_url,
          r2Key: refSource.r2_key,
          workspaceId: entry.workspaceId,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to fetch image";
        warnings.push(
          `Could not include image ${refId} (${refSource.remote_url || refSource.r2_key || "unknown"}): ${msg}`
        );
        return null;
      }
    }

    const bundledTemplates: Array<{ slotLabel: string; filename: string }> = [];
    for (const tpl of entry.slotTemplates ?? []) {
      const fetched = await tryFetchBatchImage(`template-${tpl.slotId}`, {
        id: tpl.slotId,
        storage_kind: "r2",
        r2_key: tpl.r2Key,
      });
      if (fetched) {
        const ext = extFromContentType(fetched.contentType);
        const filename = `${entry.itemNumber}-template-${slugifyLabel(tpl.label).slice(0, 32)}.${ext}`;
        zip.file(`${folder}/${filename}`, fetched.buffer);
        bundledTemplates.push({ slotLabel: tpl.label, filename });
      }
    }

    const brief = buildFlowAgentBrief({
      productTitle: entry.title,
      analysis: pack.analysis,
      prompts: pack.prompts,
      slotTemplates: bundledTemplates,
    });

    const primaryRefId = resolvePrimaryRefId(
      pack,
      entry.imagesById,
      entry.fallbackReferenceImageId,
      entry.orderedImageIds
    );
    const primarySource = primaryRefId ? entry.imagesById.get(primaryRefId) : undefined;
    if (primaryRefId && primarySource) {
      const fetched = await tryFetchBatchImage(primaryRefId, primarySource);
      if (fetched) {
        const ext = extFromContentType(fetched.contentType);
        zip.file(`${folder}/${entry.itemNumber}-ref-main.${ext}`, fetched.buffer);
      }
    }

    const secondaryIds = collectSecondaryRefIds(
      pack,
      entry.imagesById,
      primaryRefId,
      FLOW_ZIP_MAX_SECONDARY_REFS,
      entry.orderedImageIds
    );

    for (let i = 0; i < secondaryIds.length; i += 1) {
      const refId = secondaryIds[i];
      const refSource = entry.imagesById.get(refId);
      if (!refSource) continue;
      const fetched = await tryFetchBatchImage(refId, refSource);
      if (fetched) {
        const ext = extFromContentType(fetched.contentType);
        zip.file(`${folder}/${entry.itemNumber}-ref-angle-${i + 1}.${ext}`, fetched.buffer);
      }
    }

    zip.file(`${folder}/00-all-in-one-prompt.txt`, brief.allInOnePrompt);
    zip.file(`${folder}/01-agent-instructions.txt`, brief.agentInstructions);
    zip.file(`${folder}/02-agent-batch-prompt.txt`, brief.batchPrompt);
    zip.file(`${folder}/03-veo-video-prompt.txt`, brief.videoPrompt);

    if (warnings.length > 0) {
      zip.file(`${folder}/IMAGE_FETCH_NOTES.txt`, warnings.join("\n"));
    }

    includedItemNumbers.push(entry.itemNumber);
    includedLines.push(
      `- ${folder}/ (${pack.prompts.length} scenes) — ${entry.title}`
    );
  }

  const checklistLines = [
    "Google Flow Agent — Batch Export Checklist",
    "==========================================",
    "",
    `Included products (${includedLines.length}):`,
    ...(includedLines.length > 0 ? includedLines : ["(none)"]),
    "",
  ];

  if (skippedItems.length > 0) {
    checklistLines.push(
      `Skipped products without I2I prompt packs (${skippedItems.length}):`,
      ...skippedItems.map((s) => `- ${s}`),
      ""
    );
  }

  checklistLines.push(
    "4-Step Google Flow Agent Workflow (Zero Product Bleed):",
    "1. Open a fresh Google Flow project/tab per product folder: https://labs.google/fx/tools/flow",
    "2. Drag the folder's *-ref-*.jpg files into Ingredients.",
    "3. Toggle Agent mode -> paste 01-agent-instructions.txt once -> paste 02-agent-batch-prompt.txt to generate all scenes.",
    "4. (Optional) Use your best Hero image + 03-veo-video-prompt.txt in Frames to Video, then drop outputs into Studio's Batch Drop Generated Scenes.",
    ""
  );

  zip.file("00-BATCH-CHECKLIST.txt", checklistLines.join("\n"));

  const firstItem = includedItemNumbers[0] || "empty";
  const lastItem = includedItemNumbers[includedItemNumbers.length - 1] || firstItem;
  const filename =
    includedItemNumbers.length >= 2
      ? `flow-batch-${firstItem}-to-${lastItem}.zip`
      : `flow-batch-${firstItem}.zip`;

  const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });
  return {
    zipBuffer,
    filename,
    includedCount: includedLines.length,
    skippedItems,
  };
}

export async function planScenePromptsViaCloudApi(
  db: Db,
  workspaceId: string,
  productId: string
): Promise<{ pack: ScenePromptPackPayload; job: JobRecord; creditsDeducted: number }> {
  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select("id, shop_profile_id, product_group_id, source_key, title, specs, description_text, reference_image_id")
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .maybeSingle();

  if (prodErr || !product) {
    throw new NotFoundError("Product");
  }

  // Reserve the per-model ceiling before any paid work; released at 0 on failure.
  const reservationId = await reserveCredits(db, workspaceId, {
    credits: estimateCloudScenePromptCallCredits(),
    actionType: "vision_copywriting",
  });

  let planned: Awaited<ReturnType<typeof runCloudScenePlanning>>;
  try {
    planned = await runCloudScenePlanning(db, workspaceId, productId, product);
  } catch (err) {
    await releaseReservation(reservationId);
    throw err;
  }

  const { pack, job, usage } = planned;
  const estimatedUsdCost = calculateTokenUsdCost(usage.model, usage);
  let creditsDeducted = 0;
  try {
    const settlement = await settleReservation(getCreditSettlementDb(), reservationId, {
      actualCredits: usdToCredits(estimatedUsdCost),
      productId,
      provider: usage.model,
      estimatedUsdCost,
      metadata: {
        kind: "scene_prompts",
        job_id: job.id,
        pack_id: pack.id,
        model: usage.model,
        prompt_tokens: usage.promptTokens,
        output_tokens: usage.outputTokens,
        thinking_tokens: usage.thinkingTokens,
      },
    });
    creditsDeducted = settlement.actual_deducted;
  } catch (settleErr) {
    // The pack is saved; a settlement failure must not fail the request. The hold lapses in 10 minutes.
    console.error(`[scene-prompts] credit settlement failed for job ${job.id}:`, settleErr);
  }

  return { pack, job, creditsDeducted };
}

async function runCloudScenePlanning(
  db: Db,
  workspaceId: string,
  productId: string,
  product: Record<string, unknown>
): Promise<{
  pack: ScenePromptPackPayload;
  job: JobRecord;
  usage: { model: string; promptTokens: number; outputTokens: number; thinkingTokens: number };
}> {
  let sceneDesignTheme: string | null = null;
  let brandProfile: string | null = null;
  let sceneSlots: SceneSlotConfig[] | null = null;
  if (product.shop_profile_id) {
    const { data: shop } = await db
      .from("shop_profiles")
      .select("brand_profile, scene_design_theme, scene_slots")
      .eq("workspace_id", workspaceId)
      .eq("id", String(product.shop_profile_id))
      .maybeSingle();
    brandProfile = (shop?.brand_profile as string | null) ?? null;
    sceneDesignTheme = (shop?.scene_design_theme as string | null) ?? null;
    sceneSlots = (shop?.scene_slots as unknown as SceneSlotConfig[] | null) ?? null;
  }

  let siblingContext: SiblingDifferentiationContext = { drafts: [], scenes: [] };
  try {
    siblingContext = await loadSiblingDifferentiationContext(db, {
      workspaceId,
      product: {
        id: productId,
        shop_profile_id: (product.shop_profile_id as string | null) ?? null,
        product_group_id: (product.product_group_id as string | null) ?? null,
        source_key: (product.source_key as string | null) ?? null,
      },
    });
  } catch (err) {
    console.warn(`[scene-prompts] failed to load sibling context for product ${productId}:`, err);
  }

  const evidenceSheet = await prepareEvidenceSheet({
    db,
    workspaceId,
    productId,
    referenceImageId: (product.reference_image_id as string | null) ?? null,
  });

  const instruction = buildScenePromptPackInstruction({
    productTitle: (product.title as string) || "Handmade Artisan Product",
    specs: (product.specs as Record<string, unknown>) || {},
    supplierDescription: (product.description_text as string | null) ?? null,
    sceneDesignTheme,
    brandProfile,
    sceneSlots,
    siblingScenes: siblingContext.scenes,
    sheetPath: "the attached 48-tile contact sheet image",
  });

  const base64Sheet = evidenceSheet.contactSheetBuffer.toString("base64");
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)?.trim();

  if (!openaiKey && !geminiKey) {
    throw new Error(
      "No cloud Vision API key configured (set OPENAI_API_KEY or GEMINI_API_KEY)."
    );
  }

  let rawText = "";
  let usage = { model: "", promptTokens: 0, outputTokens: 0, thinkingTokens: 0 };
  // Times out before the route's maxDuration so the caller can fail the job.
  const signal = providerDeadline();
  if (openaiKey) {
    const model = process.env.OPENAI_COPY_MODEL || "gpt-4.1-mini";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `${instruction}\n\nInspect the attached contact sheet image and respond with ONLY the strict JSON object.`,
              },
              {
                type: "image_url",
                image_url: { url: `data:image/jpeg;base64,${base64Sheet}` },
              },
            ],
          },
        ],
      }),
      signal,
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI scene planning failed (${res.status}): ${errText.slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    rawText = json.choices?.[0]?.message?.content || "";
    usage = {
      model,
      promptTokens: Number(json.usage?.prompt_tokens ?? 0),
      outputTokens: Number(json.usage?.completion_tokens ?? 0),
      thinkingTokens: 0,
    };
  } else if (geminiKey) {
    const geminiModel = getGeminiScenePromptModel();
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `${instruction}\n\nInspect the attached contact sheet image and respond with ONLY the strict JSON object.`,
                },
                {
                  inline_data: {
                    mime_type: "image/jpeg",
                    data: base64Sheet,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
        signal,
      }
    );
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini scene planning failed (${res.status}): ${errText.slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
      };
    };
    rawText = json.candidates?.[0]?.content?.parts?.[0]?.text || "";
    usage = {
      model: geminiModel,
      promptTokens: Number(json.usageMetadata?.promptTokenCount ?? 0),
      outputTokens: Number(json.usageMetadata?.candidatesTokenCount ?? 0),
      thinkingTokens: Number(json.usageMetadata?.thoughtsTokenCount ?? 0),
    };
  }

  const output = parseScenePromptOutput(rawText);
  const fallbackRefId = (product.reference_image_id as string | null) ?? null;
  const flowReferenceImageId =
    resolveTileToImageId(evidenceSheet.manifest, output.flowTileNumber) ?? fallbackRefId;

  const prompts: ScenePromptPackItem[] = output.prompts.map((item) => ({
    ...item,
    referenceImageId:
      (typeof item.tileNumber === "number"
        ? resolveTileToImageId(evidenceSheet.manifest, item.tileNumber)
        : null) ??
      flowReferenceImageId ??
      fallbackRefId,
  }));

  const now = new Date().toISOString();
  const { data: jobRow, error: jobErr } = await db
    .from("jobs")
    .insert({
      workspace_id: workspaceId,
      product_id: productId,
      kind: "scene.prompts",
      status: "completed",
      executor: "direct_api",
      instruction: "Cloud Vision scene prompt planning",
      target_fields: [],
      progress_stage: "completed",
      progress_percent: 100,
      progress_message: `Planned ${prompts.length} scenes via Cloud Vision.`,
      started_at: now,
      finished_at: now,
      created_at: now,
      updated_at: now,
    })
    .select()
    .single();

  if (jobErr || !jobRow) {
    throw new Error(`Failed to record scene prompt job: ${jobErr?.message}`);
  }

  const pack = await saveScenePromptPack(db, {
    workspaceId,
    productId,
    jobId: jobRow.id as string,
    analysis: output.analysis ?? null,
    flowPrompt: output.flowPrompt,
    flowReferenceImageId,
    prompts,
  });

  return { pack, job: jobRow as JobRecord, usage };
}
