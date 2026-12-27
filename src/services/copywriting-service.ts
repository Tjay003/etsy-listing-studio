import type { Db } from "./errors";
import { getStorageService } from "./storage-service";
import { deleteProductObjects } from "./storage-delete";
import type { Json } from "@/lib/database.types";
import {
  ConflictError,
  DraftValidationError,
  InsufficientCreditsError,
  NotFoundError,
} from "./errors";
import {
  type CopywritingResultDraftV1,
  type ImageRole,
  type JobKind,
  type JobStatus,
  type ReviewStatus,
  validateCopywritingDraft,
} from "@/lib/domain/contracts";
import { prepareEvidenceSheet, type EvidenceSheetResult } from "./evidence-sheet";
import {
  getCreditSettlementDb,
  releaseReservation,
  reserveCredits,
  settleReservation,
} from "./credit-wallet-service";
import {
  calculateTokenUsdCost,
  estimateCloudTextCallCredits,
  getGeminiCopyModel,
  usdToCredits,
} from "@/lib/ai-usage-pricing";
import { buildCopywritingPrompt, COPYWRITING_SYSTEM_PROMPT } from "@/lib/copywriting/prompts";
import { fetchImageBuffer } from "@/lib/image-fetch";
import {
  callGeminiVisionText,
  callOpenAiVisionText,
  type VisionImage,
  type VisionTextResult,
} from "./cloud-vision-client";
import { describeProviderError, providerDeadline } from "@/lib/provider-timeout";
import {
  loadSiblingDifferentiationContext,
  type SiblingDifferentiationContext,
} from "./sibling-context-service";

export interface JobRecord {
  id: string;
  workspace_id: string;
  product_id: string;
  kind: JobKind;
  status: JobStatus;
  instruction: string | null;
  target_fields: string[];
  parent_draft_id: string | null;
  progress_stage: string | null;
  progress_percent: number;
  progress_message: string | null;
  error: string | null;
  attempts?: number;
  executor?: "worker" | "direct_api";
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ListingDraftRecord {
  id: string;
  product_id: string;
  workspace_id: string;
  job_id: string | null;
  version: number;
  parent_draft_id: string | null;
  title: string;
  description: string;
  tags: string[];
  category: string;
  evidence: any[];
  inspected_images: any[];
  conflicts: string[];
  omitted_fields: string[];
  warnings: any[];
  validation_issues: any[];
  review_status: ReviewStatus;
  review_note: string;
  created_at: string;
}

export interface EnqueueCopywritingJobParams {
  productId: string;
  kind?: "copywriting.create" | "copywriting.tweak";
  instruction?: string;
  targetFields?: Array<"title" | "description" | "tags" | "category">;
  parentDraftId?: string;
  forceDirectApi?: boolean;
}

export interface JobContext {
  job: JobRecord;
  product: any;
  shopProfile: any;
  images: any[];
  parentDraft?: ListingDraftRecord | null;
  evidenceSheet?: EvidenceSheetResult;
  siblingContext?: SiblingDifferentiationContext;
}

/**
 * Reserves the per-model ceiling for one Cloud vision text call (copy or
 * scene-prompt planning). Throws InsufficientCreditsError when the unreserved
 * Credit Wallet balance is below it.
 */
export async function reserveCloudTextCallCredits(db: Db, workspaceId: string): Promise<string> {
  return reserveCredits(db, workspaceId, {
    credits: estimateCloudTextCallCredits(),
    actionType: "vision_copywriting",
  });
}

export async function enqueueCopywritingJob(
  db: Db,
  workspaceId: string,
  params: EnqueueCopywritingJobParams
): Promise<JobRecord> {
  // Check product existence
  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select("id, shop_profile_id")
    .eq("workspace_id", workspaceId)
    .eq("id", params.productId)
    .maybeSingle();

  if (prodErr || !product) {
    throw new NotFoundError("Product");
  }

  // Get workspace to check copywriting mode
  const { data: workspace, error: wsErr } = await db
    .from("workspaces")
    .select("copywriting_mode")
    .eq("id", workspaceId)
    .maybeSingle();

  if (wsErr || !workspace) {
    throw new NotFoundError("Workspace");
  }

  const kind = params.kind || "copywriting.create";
  const targetFields = params.targetFields || [];
  const parentDraftId = params.parentDraftId || null;
  const useDirectApi =
    Boolean(params.forceDirectApi) || workspace.copywriting_mode === "direct_api";

  const reservationId = useDirectApi ? await reserveCloudTextCallCredits(db, workspaceId) : null;

  const { data: job, error: jobErr } = await db
    .from("jobs")
    .insert({
      workspace_id: workspaceId,
      product_id: params.productId,
      kind,
      status: "queued",
      instruction: params.instruction || null,
      target_fields: targetFields,
      parent_draft_id: parentDraftId,
      progress_stage: "queued",
      progress_percent: 0,
      progress_message: "Waiting for processing.",
      executor: useDirectApi ? "direct_api" : "worker",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (jobErr || !job) {
    if (reservationId) await releaseReservation(reservationId);
    throw new Error(`Failed to enqueue job: ${jobErr?.message}`);
  }

  // Execute in-process when workspace or request uses Cloud direct_api mode
  if (reservationId) {
    const executed = await executeDirectApiJob(db, workspaceId, job.id, { reservationId });
    return executed.job;
  }

  return job as JobRecord;
}

export async function listJobs(
  db: Db,
  workspaceId: string,
  options?: { status?: JobStatus; productId?: string }
): Promise<JobRecord[]> {
  const fetchJobs = async () => {
    let query = db
      .from("jobs")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false });

    if (options?.status) {
      query = query.eq("status", options.status);
    }
    if (options?.productId) {
      query = query.eq("product_id", options.productId);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data || []) as JobRecord[];
  };

  const jobs = await fetchJobs();
  return (await reclaimIfStale(db, workspaceId, jobs)) ? fetchJobs() : jobs;
}

export async function getJobById(db: Db, jobId: string): Promise<JobRecord> {
  const { data, error } = await db
    .from("jobs")
    .select("*")
    .eq("id", jobId)
    .maybeSingle();

  if (error || !data) {
    throw new NotFoundError("Job");
  }
  return data as JobRecord;
}

/**
 * Job lease: re-queue (or fail) processing jobs whose heartbeat
 * (`updated_at`) is older than 15 minutes. No workspace = every workspace
 * (service_role only). Skipped for test doubles without `rpc`.
 */
export async function reclaimStaleJobs(db: Db, workspaceId?: string): Promise<number> {
  if (typeof (db as { rpc?: unknown }).rpc !== "function") return 0;
  const { data, error } = await db.rpc("reclaim_stale_jobs", {
    p_workspace_id: (workspaceId ?? null) as unknown as string,
  });
  if (error) throw new Error(`Failed to reclaim stale jobs: ${error.message}`);
  return Number(data ?? 0);
}

/** Matches the 15-minute lease in `reclaim_stale_jobs`. */
const JOB_LEASE_MS = 15 * 60 * 1000;

function isStaleProcessingJob(job: Pick<JobRecord, "status" | "updated_at">): boolean {
  return (
    job.status === "processing" &&
    Date.parse(job.updated_at) < Date.now() - JOB_LEASE_MS
  );
}

/**
 * Read-path job lease: runs `reclaim_stale_jobs` only when one of the jobs a
 * read just fetched is a stale processing job, and never fails the read.
 * Returns true when it reclaimed (the caller should re-read).
 */
export async function reclaimIfStale(
  db: Db,
  workspaceId: string,
  jobs: Array<Pick<JobRecord, "status" | "updated_at">>
): Promise<boolean> {
  if (!jobs.some(isStaleProcessingJob)) return false;
  try {
    await reclaimStaleJobs(db, workspaceId);
    return true;
  } catch (err) {
    console.error(`[jobs] could not reclaim stale jobs for workspace ${workspaceId}:`, err);
    return false;
  }
}

export async function claimNextJob(
  db: Db,
  workspaceId?: string
): Promise<JobRecord | null> {
  await reclaimStaleJobs(db, workspaceId);

  let query = db
    .from("jobs")
    .select("*")
    .eq("status", "queued")
    .in("kind", ["copywriting.create", "copywriting.tweak", "scene.prompts"])
    .order("created_at", { ascending: true })
    .limit(1);

  if (workspaceId) {
    query = query.eq("workspace_id", workspaceId);
  }

  const { data: candidates, error } = await query;
  if (error) throw new Error(error.message);
  if (!candidates || candidates.length === 0) return null;

  const candidate = candidates[0];
  const now = new Date().toISOString();

  const { data: claimed, error: updateErr } = await db
    .from("jobs")
    .update({
      status: "processing",
      started_at: now,
      progress_stage: "claimed",
      progress_percent: 5,
      progress_message: "Job claimed and initializing.",
      attempts: Number(candidate.attempts ?? 0) + 1,
      updated_at: now,
    })
    .eq("id", candidate.id)
    .eq("status", "queued") // optimistic lock
    .select()
    .maybeSingle();

  if (updateErr) throw new Error(updateErr.message);
  return claimed ? (claimed as JobRecord) : null;
}

export async function getJobContext(db: Db, jobId: string): Promise<JobContext> {
  const job = await getJobById(db, jobId);

  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select("*")
    .eq("workspace_id", job.workspace_id)
    .eq("id", job.product_id)
    .maybeSingle();

  if (prodErr || !product) {
    throw new NotFoundError("Product for job");
  }

  const { data: shopProfile } = await db
    .from("shop_profiles")
    .select("*")
    .eq("workspace_id", job.workspace_id)
    .eq("id", product.shop_profile_id)
    .maybeSingle();

  const { data: images } = await db
    .from("product_images")
    .select("*")
    .eq("workspace_id", job.workspace_id)
    .eq("product_id", product.id)
    .order("sort_index", { ascending: true });

  let parentDraft: ListingDraftRecord | null = null;
  if (job.parent_draft_id) {
    const { data: pDraft } = await db
      .from("listing_drafts")
      .select("*")
      .eq("workspace_id", job.workspace_id)
      .eq("id", job.parent_draft_id)
      .maybeSingle();
    parentDraft = pDraft as ListingDraftRecord | null;
  }

  // Update progress milestone to context
  await updateJobProgress(
    db,
    jobId,
    "context",
    15,
    "Reading product specs & facts."
  );

  let evidenceSheet: EvidenceSheetResult | undefined;
  try {
    evidenceSheet = await prepareEvidenceSheet({
      db,
      workspaceId: job.workspace_id,
      productId: product.id,
      referenceImageId: product.reference_image_id,
      sizingImageIds: product.sizing_image_ids ?? [],
    });
  } catch (err) {
    // If image fetching fails, continue without evidenceSheet
  }

  let siblingContext: SiblingDifferentiationContext = { drafts: [], scenes: [] };
  try {
    siblingContext = await loadSiblingDifferentiationContext(db, {
      workspaceId: job.workspace_id,
      product,
    });
  } catch (err) {
    console.warn(`[copywriting] failed to load sibling context for job ${jobId}:`, err);
  }

  return {
    job,
    product,
    shopProfile: shopProfile || {},
    images: images || [],
    parentDraft,
    evidenceSheet,
    siblingContext,
  };
}

export async function updateJobProgress(
  db: Db,
  jobId: string,
  stage: string,
  percent: number,
  message: string
): Promise<JobRecord> {
  const { data, error } = await db
    .from("jobs")
    .update({
      progress_stage: stage,
      progress_percent: percent,
      progress_message: message,
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId)
    .select()
    .maybeSingle();

  if (error || !data) {
    throw new Error(`Failed to update job progress: ${error?.message || "Job not found"}`);
  }
  return data as JobRecord;
}

export { DraftValidationError };

interface ValidatedCompletion {
  job: JobRecord;
  effectiveDraft: CopywritingResultDraftV1;
  validationIssues: ReturnType<typeof validateCopywritingDraft>;
}

export async function completeJob(
  db: Db,
  jobId: string,
  draft: CopywritingResultDraftV1
): Promise<{ draft: ListingDraftRecord; job: JobRecord }> {
  const job = await getJobById(db, jobId);
  // Worker retry after a successful save (e.g. a network timeout): return the saved draft.
  if (job.status === "completed") {
    return getCompletedJobResult(db, job);
  }
  const validated = await validateJobCompletion(db, job, draft);
  return saveJobCompletion(db, validated);
}

async function getCompletedJobResult(
  db: Db,
  job: JobRecord
): Promise<{ draft: ListingDraftRecord; job: JobRecord }> {
  const { data: drafts, error } = await db
    .from("listing_drafts")
    .select("*")
    .eq("job_id", job.id)
    .order("version", { ascending: false })
    .limit(1);
  if (error) throw new Error(`Failed to load listing draft: ${error.message}`);
  if (!drafts || drafts.length === 0) {
    throw new ConflictError("Job is completed but has no listing draft.");
  }
  return { draft: drafts[0] as ListingDraftRecord, job };
}

/** Merges tweak fields and validates a result draft without writing anything. */
async function validateJobCompletion(
  db: Db,
  job: JobRecord,
  draft: CopywritingResultDraftV1
): Promise<ValidatedCompletion> {
  if (job.status !== "processing") {
    throw new ConflictError(`Job is ${job.status}; only a processing job can be completed.`);
  }

  let effectiveDraft = draft;

  // If tweak job, merge with parent draft
  if (job.kind === "copywriting.tweak" && job.parent_draft_id) {
    const { data: parent } = await db
      .from("listing_drafts")
      .select("*")
      .eq("id", job.parent_draft_id)
      .maybeSingle();

    if (!parent) {
      throw new NotFoundError("Parent draft for tweak");
    }

    const selectedFields = new Set(job.target_fields);
    const proposedListing = draft?.listing;

    effectiveDraft = {
      listing: {
        title: selectedFields.has("title")
          ? String(proposedListing?.title ?? "")
          : parent.title,
        description: selectedFields.has("description")
          ? String(proposedListing?.description ?? "")
          : parent.description,
        tags: selectedFields.has("tags")
          ? Array.isArray(proposedListing?.tags)
            ? proposedListing.tags
            : []
          : parent.tags,
        category: selectedFields.has("category")
          ? String(proposedListing?.category ?? "")
          : parent.category,
        price: null,
      },
      evidence: (parent.evidence || []) as unknown as CopywritingResultDraftV1["evidence"],
      inspected_images: (parent.inspected_images || []) as unknown as CopywritingResultDraftV1["inspected_images"],
      conflicts: parent.conflicts || [],
      omitted_fields: parent.omitted_fields || [],
      warnings: (parent.warnings || []) as unknown as CopywritingResultDraftV1["warnings"],
      notes: draft?.notes ?? parent.review_note,
    };
  }

  // Load shop profile for custom banned language
  const { data: product } = await db
    .from("source_products")
    .select("shop_profile_id")
    .eq("id", job.product_id)
    .maybeSingle();

  let bannedLanguage: string | undefined;
  if (product?.shop_profile_id) {
    const { data: shop } = await db
      .from("shop_profiles")
      .select("banned_language")
      .eq("id", product.shop_profile_id)
      .maybeSingle();
    bannedLanguage = shop?.banned_language;
  }

  // Validate draft
  const validationIssues = validateCopywritingDraft(effectiveDraft, {
    bannedLanguage,
  });

  const blockingIssues = validationIssues.filter((i) => i.severity === "blocking");
  const blockingWarnings = Array.isArray(effectiveDraft.warnings)
    ? effectiveDraft.warnings.filter((w) => w.severity === "blocking")
    : [];

  if (blockingIssues.length > 0 || blockingWarnings.length > 0) {
    const msgs = [
      ...blockingIssues.map((i) => i.message),
      ...blockingWarnings.map((w) => w.message),
    ].join(" ");
    throw new DraftValidationError(msgs);
  }

  return { job, effectiveDraft, validationIssues };
}

interface CompleteCopywritingJobRpcResult {
  outcome: "completed" | "already_completed" | "conflict";
  status: JobStatus;
  draft: ListingDraftRecord | null;
  job: JobRecord;
}

/**
 * Saves the validated draft as the next listing version and marks the job
 * completed in one transaction (`complete_copywriting_job` RPC). A job that is
 * already completed returns its existing draft, so a retry never duplicates it.
 */
async function saveJobCompletion(
  db: Db,
  { job, effectiveDraft, validationIssues }: ValidatedCompletion
): Promise<{ draft: ListingDraftRecord; job: JobRecord }> {
  const { data, error } = await db.rpc("complete_copywriting_job", {
    p_job_id: job.id,
    p_draft: {
      title: effectiveDraft.listing.title,
      description: effectiveDraft.listing.description,
      tags: effectiveDraft.listing.tags,
      category: effectiveDraft.listing.category,
      evidence: effectiveDraft.evidence || [],
      inspected_images: effectiveDraft.inspected_images || [],
      conflicts: effectiveDraft.conflicts || [],
      omitted_fields: effectiveDraft.omitted_fields || [],
      warnings: effectiveDraft.warnings || [],
      validation_issues: validationIssues,
      review_note: effectiveDraft.notes || "",
    } as unknown as Json,
  });

  if (error) {
    if (error.code === "P0002") throw new NotFoundError("Job");
    throw new Error(`Failed to save listing draft: ${error.message}`);
  }

  const result = data as CompleteCopywritingJobRpcResult | null;
  if (!result) {
    throw new Error("Failed to save listing draft: empty response.");
  }
  if (result.outcome === "conflict") {
    throw new ConflictError(`Job is ${result.status}; only a processing job can be completed.`);
  }
  if (!result.draft) {
    throw new ConflictError("Job is completed but has no listing draft.");
  }

  return { draft: result.draft, job: result.job };
}

/**
 * Marks a processing job failed. Pass the `attempt` the caller claimed (the
 * job's `attempts` at claim time) so a stale worker, whose job was re-queued
 * and claimed again, cannot fail the newer attempt. Throws ConflictError when
 * the job is no longer processing (or belongs to another attempt).
 */
export async function failJob(
  db: Db,
  jobId: string,
  error: string,
  options?: { attempt?: number }
): Promise<JobRecord> {
  const now = new Date().toISOString();
  let query = db
    .from("jobs")
    .update({
      status: "failed",
      error,
      finished_at: now,
      updated_at: now,
    })
    .eq("id", jobId)
    .eq("status", "processing");
  if (typeof options?.attempt === "number") {
    query = query.eq("attempts", options.attempt);
  }
  const { data, error: updateErr } = await query.select().maybeSingle();

  if (updateErr) {
    throw new Error(`Failed to fail job: ${updateErr.message}`);
  }
  if (!data) {
    throw new ConflictError("Job is no longer processing for this attempt; not marking it failed.");
  }
  return data as JobRecord;
}

export async function cancelJob(db: Db, jobId: string): Promise<JobRecord> {
  const now = new Date().toISOString();
  const { data, error: updateErr } = await db
    .from("jobs")
    .update({
      status: "cancelled",
      finished_at: now,
      updated_at: now,
    })
    .eq("id", jobId)
    .select()
    .single();

  if (updateErr || !data) {
    throw new Error(`Failed to cancel job: ${updateErr?.message}`);
  }
  return data as JobRecord;
}

export async function cancelQueuedJobs(
  db: Db,
  workspaceId: string
): Promise<{ cancelledCount: number; jobs: JobRecord[] }> {
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("jobs")
    .update({
      status: "cancelled",
      finished_at: now,
      updated_at: now,
    })
    .eq("workspace_id", workspaceId)
    .eq("status", "queued")
    .select();

  if (error) {
    throw new Error(`Failed to cancel queued jobs: ${error.message}`);
  }

  const jobs = (data ?? []) as JobRecord[];
  return { cancelledCount: jobs.length, jobs };
}

/** A Cloud copy job that ended `failed`; carries the failed job row for the API response. */
export class CloudCopyJobFailedError extends Error {
  readonly job: JobRecord;
  readonly status: 422 | 500 | 502;

  constructor(job: JobRecord, status: 422 | 500 | 502, cause: unknown) {
    super(job.error || "Cloud copy job failed.");
    this.name = "CloudCopyJobFailedError";
    this.job = job;
    this.status = status;
    this.cause = cause;
  }
}

const MAX_JOB_ERROR_LENGTH = 500;

function shortErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > MAX_JOB_ERROR_LENGTH ? `${msg.slice(0, MAX_JOB_ERROR_LENGTH - 1)}…` : msg;
}

/**
 * Runs one Cloud copy job in-process: reserve → generate → validate → save →
 * settle. The Credit Wallet is only charged (the actual token cost) once the
 * Listing Draft is saved; any earlier failure releases the reservation at 0.
 * Pass `reservationId` when the caller already reserved (enqueue does, so an
 * empty wallet never creates a job).
 */
export async function executeDirectApiJob(
  db: Db,
  workspaceId: string,
  jobId: string,
  options?: { reservationId?: string }
): Promise<{ draft: ListingDraftRecord; job: JobRecord }> {
  const reservationId =
    options?.reservationId ?? (await reserveCloudTextCallCredits(db, workspaceId));

  let stage: "setup" | "provider" | "validation" | "save" = "setup";
  let saved: { draft: ListingDraftRecord; job: JobRecord };
  let usage: VisionUsage | undefined;
  let productId: string;
  let generatedDraft: CopywritingResultDraftV1 | undefined;

  try {
    // Claim the job first
    const now = new Date().toISOString();
    await db
      .from("jobs")
      .update({
        status: "processing",
        started_at: now,
        progress_stage: "claimed",
        progress_percent: 5,
        progress_message: "Processing in direct_api mode.",
        updated_at: now,
      })
      .eq("id", jobId);

    const context = await getJobContext(db, jobId);
    productId = context.product.id;

    // Advance progress to synthesis
    await updateJobProgress(
      db,
      jobId,
      "synthesis",
      65,
      "Writing SEO title, tags & story"
    );

    // Generate draft (if provider fails, 0 credits are deducted)
    stage = "provider";
    const generated = await generateCopywritingDraftWithVision(context);
    generatedDraft = sanitizeCloudListingDraft(generated.draft);
    usage = generated.usage;

    // Advance progress to validation
    stage = "validation";
    await updateJobProgress(
      db,
      jobId,
      "validation",
      85,
      "Auditing Etsy platform rules & limits"
    );

    // Validate before charging: a rejected draft costs nothing
    // context.job was read after the claim above; the save RPC re-checks the status.
    let validated: ValidatedCompletion;
    try {
      validated = await validateJobCompletion(db, context.job, generatedDraft);
    } catch (valErr) {
      if (
        valErr instanceof DraftValidationError &&
        /defensible listing category|useful tag/i.test(valErr.message)
      ) {
        const valMsg = shortErrorMessage(valErr);
        console.warn(
          `[copywriting] Cloud copy job ${jobId} retrying once after empty category/tags:`,
          { model: usage.model, error: valMsg }
        );
        try {
          const retried = await generateCopywritingDraftWithVision(
            context,
            `Previous output failed validation (${valMsg}). You MUST populate listing.category with a specific Etsy category path and listing.tags with 13 unique tags (<= 20 chars each).`
          );
          generatedDraft = sanitizeCloudListingDraft(retried.draft);
          usage = {
            model: retried.usage.model,
            promptTokens: usage.promptTokens + retried.usage.promptTokens,
            outputTokens: usage.outputTokens + retried.usage.outputTokens,
            thinkingTokens: usage.thinkingTokens + retried.usage.thinkingTokens,
            estimatedUsdCost: Number(
              (usage.estimatedUsdCost + retried.usage.estimatedUsdCost).toFixed(6)
            ),
          };
        } catch {
          throw valErr;
        }
        validated = await validateJobCompletion(db, context.job, generatedDraft);
      } else {
        throw valErr;
      }
    }

    stage = "save";
    saved = await saveJobCompletion(db, validated);
  } catch (err) {
    await releaseReservation(reservationId);

    const status =
      err instanceof DraftValidationError ? 422 : stage === "provider" ? 502 : 500;
    // Operators see jobs.error in the job list: validation messages are written
    // for them; provider and database text is logged here, never stored.
    if (status === 422) {
      const draftObj = generatedDraft as unknown as Record<string, unknown> | undefined;
      const listingObj =
        draftObj && typeof draftObj.listing === "object" && draftObj.listing !== null
          ? (draftObj.listing as Record<string, unknown>)
          : undefined;
      console.warn(
        `[copywriting] Cloud copy job ${jobId} failed validation:`,
        shortErrorMessage(err),
        {
          model: usage?.model,
          category: generatedDraft?.listing?.category,
          tagsCount: generatedDraft?.listing?.tags?.length ?? 0,
          draftKeys: draftObj ? Object.keys(draftObj) : [],
          listingKeys: listingObj ? Object.keys(listingObj) : [],
        }
      );
    } else {
      console.error(`[copywriting] Cloud copy job ${jobId} failed (${stage}):`, err);
    }
    const storedError =
      status === 422
        ? shortErrorMessage(err)
        : status === 502
          ? "The Cloud copy provider failed. Please try again."
          : "The Cloud copy job failed. Please try again.";

    let failedJob: JobRecord;
    try {
      failedJob = await failJob(db, jobId, storedError);
    } catch (failErr) {
      console.error(`[copywriting] could not mark job ${jobId} failed:`, failErr);
      throw err;
    }
    throw new CloudCopyJobFailedError(failedJob, status, err);
  }

  // The draft is saved: charge the actual token cost against the reservation.
  // A settlement failure must not fail a saved job; the hold lapses in 10 minutes.
  try {
    await settleReservation(getCreditSettlementDb(), reservationId, {
      actualCredits: usdToCredits(usage.estimatedUsdCost),
      productId,
      provider: usage.model,
      estimatedUsdCost: usage.estimatedUsdCost,
      metadata: {
        job_id: jobId,
        model: usage.model,
        prompt_tokens: usage.promptTokens,
        output_tokens: usage.outputTokens,
        thinking_tokens: usage.thinkingTokens,
      },
    });
  } catch (settleErr) {
    console.error(`[copywriting] credit settlement failed for job ${jobId}:`, settleErr);
  }

  return saved;
}

export const executeDirectApiCopywriting = executeDirectApiJob;


const COPYWRITING_GEMINI_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    listing: {
      type: "OBJECT",
      properties: {
        title: { type: "STRING" },
        description: { type: "STRING" },
        tags: { type: "ARRAY", minItems: 1, items: { type: "STRING" } },
        category: { type: "STRING" },
        price: { type: "NUMBER", nullable: true },
      },
      required: ["title", "description", "tags", "category", "price"],
    },
    evidence: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          field: { type: "STRING" },
          value: { type: "STRING" },
          kind: { type: "STRING" },
          source_path: { type: "STRING" },
          excerpt: { type: "STRING" },
        },
        required: ["id", "field", "value", "kind", "source_path", "excerpt"],
      },
    },
    inspected_images: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          relative_path: { type: "STRING" },
          role: { type: "STRING" },
          purpose: { type: "STRING" },
        },
        required: ["relative_path", "role", "purpose"],
      },
    },
    conflicts: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          field: { type: "STRING" },
          description: { type: "STRING" },
          sources: { type: "ARRAY", items: { type: "STRING" } },
        },
      },
    },
    omitted_fields: { type: "ARRAY", items: { type: "STRING" } },
    warnings: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          code: { type: "STRING" },
          message: { type: "STRING" },
          severity: { type: "STRING" },
        },
      },
    },
    notes: { type: "STRING", nullable: true },
  },
  required: [
    "listing",
    "evidence",
    "inspected_images",
    "conflicts",
    "omitted_fields",
    "warnings",
  ],
};

const COPYWRITING_OPENAI_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    listing: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        category: { type: "string" },
        price: { type: ["number", "null"] },
      },
      required: ["title", "description", "tags", "category", "price"],
    },
    evidence: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          field: { type: "string" },
          value: { type: "string" },
          kind: { type: "string" },
          source_path: { type: "string" },
          excerpt: { type: "string" },
        },
        required: ["id", "field", "value", "kind", "source_path", "excerpt"],
      },
    },
    inspected_images: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          relative_path: { type: "string" },
          role: { type: "string" },
          purpose: { type: "string" },
        },
        required: ["relative_path", "role", "purpose"],
      },
    },
    conflicts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          field: { type: "string" },
          description: { type: "string" },
          sources: { type: "array", items: { type: "string" } },
        },
        required: ["field", "description", "sources"],
      },
    },
    omitted_fields: { type: "array", items: { type: "string" } },
    warnings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          code: { type: "string" },
          message: { type: "string" },
          severity: { type: "string" },
        },
        required: ["code", "message", "severity"],
      },
    },
    notes: { type: ["string", "null"] },
  },
  required: [
    "listing",
    "evidence",
    "inspected_images",
    "conflicts",
    "omitted_fields",
    "warnings",
    "notes",
  ],
};

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/**
 * Parses and normalizes a Cloud LLM JSON response into CopywritingResultDraftV1.
 * Models without strict schema enforcement occasionally place `tags`, `category`,
 * or `price` at the root object instead of nested inside `listing`.
 */
export function parseDraftJson(text: string): CopywritingResultDraftV1 {
  const raw = JSON.parse(stripJsonCodeFences(text)) as unknown;
  const parsed = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== "object" || !parsed.listing || typeof parsed.listing !== "object") {
    throw new Error("Model response did not contain a listing.");
  }

  const rawListing = parsed.listing as Record<string, unknown>;
  const tags = Array.isArray(rawListing.tags)
    ? rawListing.tags
    : Array.isArray(parsed.tags)
      ? parsed.tags
      : [];
  const category =
    typeof rawListing.category === "string" && rawListing.category.trim().length > 0
      ? rawListing.category
      : typeof parsed.category === "string"
        ? parsed.category
        : "";
  const rawPrice =
    rawListing.price !== undefined && rawListing.price !== ""
      ? rawListing.price
      : parsed.price;
  const price = rawPrice === undefined || rawPrice === "" ? null : (rawPrice as null);

  return {
    ...(parsed as unknown as CopywritingResultDraftV1),
    listing: {
      title: String(rawListing.title ?? ""),
      description: String(rawListing.description ?? ""),
      tags: tags.map((tag) => String(tag)),
      category,
      price,
    },
  };
}

/**
 * Normalizes Cloud LLM listing tags (<= 13 unique tags, <= 20 chars each) so minor
 * overruns like 21-char tags don't trigger a 422 while preserving title/category/price checks.
 */
export function sanitizeCloudListingDraft(
  draft: CopywritingResultDraftV1
): CopywritingResultDraftV1 {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const rawTag of draft.listing.tags ?? []) {
    let tag = String(rawTag ?? "").replace(/\s+/g, " ").trim();
    if (!tag) continue;
    if (tag.length > 20) {
      const words = tag.split(" ");
      while (words.length > 1 && words.join(" ").length > 20) {
        words.pop();
      }
      tag = words.join(" ").trim();
      if (!tag || tag.length > 20) continue;
    }
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 13) break;
  }

  return {
    ...draft,
    listing: {
      ...draft.listing,
      tags,
    },
  };
}

type VisionUsage = {
  model: string;
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  estimatedUsdCost: number;
};

type VisionGenerationResult = {
  draft: CopywritingResultDraftV1;
  usage: VisionUsage;
};

function toVisionGenerationResult({ text, usage }: VisionTextResult): VisionGenerationResult {
  return {
    draft: parseDraftJson(text),
    usage: { ...usage, estimatedUsdCost: calculateTokenUsdCost(usage.model, usage) },
  };
}

async function callGeminiVision(
  apiKey: string,
  prompt: string,
  images: VisionImage[],
  signal: AbortSignal
): Promise<VisionGenerationResult> {
  return toVisionGenerationResult(
    await callGeminiVisionText(apiKey, {
      systemPrompt: COPYWRITING_SYSTEM_PROMPT,
      prompt,
      images,
      temperature: 0.2,
      responseSchema: COPYWRITING_GEMINI_RESPONSE_SCHEMA,
      signal,
    })
  );
}

async function callOpenAiVision(
  apiKey: string,
  prompt: string,
  images: VisionImage[],
  signal: AbortSignal
): Promise<VisionGenerationResult> {
  return toVisionGenerationResult(
    await callOpenAiVisionText(apiKey, {
      systemPrompt: COPYWRITING_SYSTEM_PROMPT,
      prompt,
      images,
      temperature: 0.2,
      openAiJsonSchema: {
        name: "copywriting_listing_draft",
        schema: COPYWRITING_OPENAI_JSON_SCHEMA,
      },
      signal,
    })
  );
}

async function generateCopywritingDraftWithVision(
  context: JobContext,
  repairHint?: string
): Promise<VisionGenerationResult> {
  const productTitle = context.product.title || "Handmade Artisan Product";
  const specs = context.product.specs || {};
  const isTweak = context.job.kind === "copywriting.tweak";
  const targetFields = context.job.target_fields || [];

  // Identify the 2 primary images: reference image + first main image
  const images = context.images || [];
  const refImage = images.find((img) => img.id === context.product.reference_image_id) || images[0];
  const firstMainImage =
    images.find((img) => img.role === "main" && img.id !== refImage?.id) ||
    images.find((img) => img.role === "main") ||
    images.find((img) => img.id !== refImage?.id);

  const primaryImageRecords = [refImage, firstMainImage].filter(
    (img, idx, arr): img is NonNullable<typeof img> =>
      Boolean(img) && arr.findIndex((other) => other?.id === img?.id) === idx
  );

  // Live providers: Gemini first, OpenAI vision as fallback. Mock copy is only
  // allowed in tests or when ALLOW_MOCK_COPY=true; otherwise fail fast.
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  const isTest = process.env.NODE_ENV === "test";
  const allowMock =
    (isTest && process.env.VITEST_MOCK_FETCH !== "true") ||
    process.env.ALLOW_MOCK_COPY === "true";

  if (!geminiKey && !openaiKey && !allowMock) {
    throw new Error(
      "No cloud LLM API key configured for direct_api copywriting. Set GEMINI_API_KEY (or GOOGLE_API_KEY) or OPENAI_API_KEY, switch to CLI queue mode, or set ALLOW_MOCK_COPY=true for offline mock copy."
    );
  }

  if ((geminiKey || openaiKey) && (!isTest || process.env.VITEST_MOCK_FETCH === "true")) {
    const basePrompt = buildCopywritingPrompt({
      productTitle,
      specs,
      supplierDescription: context.product.description_text,
      shopProfile: context.shopProfile,
      instruction: context.job.instruction || undefined,
      isTweak,
      parentDraft: context.parentDraft,
      targetFields,
      siblingDrafts: context.siblingContext?.drafts,
    });
    const prompt = repairHint
      ? `${basePrompt}\n\nVALIDATION REPAIR REQUIRED: ${repairHint}`
      : basePrompt;

    // Reference image + first main image + the 48-tile contact sheet
    const images64: Array<{ mimeType: string; data: string }> = [];
    for (const pImg of primaryImageRecords) {
      try {
        const fetched = await fetchImageBuffer({
          storageKind: pImg.storage_kind,
          remoteUrl: pImg.remote_url,
          r2Key: pImg.r2_key,
          workspaceId: context.job.workspace_id,
        });
        images64.push({
          mimeType: fetched.contentType || "image/jpeg",
          data: fetched.buffer.toString("base64"),
        });
      } catch {
        // Non-fatal if a primary image cannot be fetched remotely
      }
    }
    if (context.evidenceSheet?.contactSheetBuffer) {
      images64.push({
        mimeType: "image/jpeg",
        data: context.evidenceSheet.contactSheetBuffer.toString("base64"),
      });
    }

    const errors: string[] = [];
    // One deadline for both providers keeps the fallback under the route limit.
    const signal = providerDeadline();
    if (geminiKey) {
      try {
        return await callGeminiVision(geminiKey, prompt, images64, signal);
      } catch (e) {
        errors.push(`Gemini: ${(describeProviderError(e, "Gemini") as Error).message}`);
      }
    }
    if (openaiKey) {
      try {
        return await callOpenAiVision(openaiKey, prompt, images64, signal);
      } catch (e) {
        errors.push(`OpenAI: ${(describeProviderError(e, "OpenAI") as Error).message}`);
      }
    }
    if (!allowMock) {
      throw new Error(`Cloud copywriting failed. ${errors.join(" | ")}`);
    }
  }

  // Deterministic mock generation (perfect for test runs and offline dev)
  const cleanTitle = productTitle.replace(/[^\w\s-]/g, "").trim();
  let generatedTitle = cleanTitle;
  if (isTweak && targetFields.includes("title") && context.job.instruction) {
    generatedTitle = `${context.job.instruction.trim()}, ${cleanTitle}`.slice(0, 130);
  } else if (cleanTitle.length < 80) {
    generatedTitle = `${cleanTitle}, Quality Artisan Home Decor, Gift for Her`.slice(0, 135);
  } else {
    generatedTitle = cleanTitle.slice(0, 135);
  }

  const generatedTags = [
    "artisan craft",
    "home decor gift",
    "unique gift",
    "handmade item",
    "boho aesthetic",
    "modern design",
    "cozy living",
    "gift for her",
    "personalized gift",
    "trending decor",
    "etsy find",
  ];

  const mockModel = getGeminiCopyModel();
  const mockPromptTokens = 1200;
  const mockOutputTokens = 450;

  return {
    draft: {
      listing: {
        title: generatedTitle,
        description:
          `Discover this carefully crafted ${productTitle}.\n\n` +
          `- Made with authentic care and high quality materials.\n` +
          `- Perfect addition for your daily home aesthetic.\n` +
          `- Ideal for gifting to someone special.\n\n` +
          (context.shopProfile?.policy_footer && context.shopProfile?.require_policy_footer
            ? `\n${context.shopProfile.policy_footer}`
            : ""),
        tags: generatedTags,
        category: "Home & Living > Home Decor",
        price: null,
      },
      evidence: [
        {
          id: "ev-auto-1",
          field: "product_title",
          value: productTitle,
          kind: "supplier_fact",
          source_path: "source_product",
          excerpt: `Title: ${productTitle}`,
        },
      ],
      inspected_images: [
        {
          relative_path: "contact-sheet",
          role: "main",
          purpose: "Multi-angle visual inspection",
        },
      ],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
      notes: "Generated via vision copywriting engine",
    },
    usage: {
      model: mockModel,
      promptTokens: mockPromptTokens,
      outputTokens: mockOutputTokens,
      thinkingTokens: 0,
      estimatedUsdCost: calculateTokenUsdCost(mockModel, {
        promptTokens: mockPromptTokens,
        outputTokens: mockOutputTokens,
      }),
    },
  };
}

export async function getListingDrafts(
  db: Db,
  workspaceId: string,
  productId: string
): Promise<ListingDraftRecord[]> {
  const { data, error } = await db
    .from("listing_drafts")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .order("version", { ascending: false });

  if (error) throw new Error(error.message);
  return (data || []) as ListingDraftRecord[];
}

export async function approveDraft(
  db: Db,
  workspaceId: string,
  draftId: string,
  reviewNote?: string
): Promise<ListingDraftRecord> {
  const { data: draft, error: fetchErr } = await db
    .from("listing_drafts")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", draftId)
    .maybeSingle();

  if (fetchErr || !draft) {
    throw new NotFoundError("Listing draft");
  }

  const { data: updated, error: updateErr } = await db
    .from("listing_drafts")
    .update({
      review_status: "approved",
      review_note: reviewNote || "Approved",
    })
    .eq("id", draftId)
    .select()
    .single();

  if (updateErr || !updated) {
    throw new Error(`Failed to approve draft: ${updateErr?.message}`);
  }

  // Update source_products status to 'approved'
  await db
    .from("source_products")
    .update({ status: "approved" })
    .eq("workspace_id", workspaceId)
    .eq("id", draft.product_id);

  return updated as ListingDraftRecord;
}

export interface BatchApproveResult {
  approvedProductIds: string[];
  approvedCount: number;
  skippedCount: number;
}

export async function batchApproveLatestDrafts(
  db: Db,
  workspaceId: string,
  productIds: string[],
  reviewNote = "Batch approved"
): Promise<BatchApproveResult> {
  const uniqueIds = Array.from(
    new Set(
      productIds
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter(Boolean)
    )
  ).slice(0, 100);

  if (uniqueIds.length === 0) {
    return { approvedProductIds: [], approvedCount: 0, skippedCount: 0 };
  }

  const { data: drafts, error: draftsErr } = await db
    .from("listing_drafts")
    .select("id, product_id, version, review_status")
    .eq("workspace_id", workspaceId)
    .in("product_id", uniqueIds)
    .order("version", { ascending: false });

  if (draftsErr) {
    throw new Error(`Failed to load drafts for batch approval: ${draftsErr.message}`);
  }

  const latestByProduct = new Map<string, { id: string; review_status: string }>();
  for (const row of drafts || []) {
    const pid = row.product_id as string;
    if (!latestByProduct.has(pid)) {
      latestByProduct.set(pid, {
        id: row.id as string,
        review_status: row.review_status as string,
      });
    }
  }

  const approvedProductIds = Array.from(latestByProduct.keys());
  const draftIdsToApprove = Array.from(latestByProduct.values()).map((d) => d.id);

  if (draftIdsToApprove.length > 0) {
    const { error: approveErr } = await db
      .from("listing_drafts")
      .update({
        review_status: "approved",
        review_note: reviewNote || "Batch approved",
      })
      .eq("workspace_id", workspaceId)
      .in("id", draftIdsToApprove);

    if (approveErr) {
      throw new Error(`Failed to batch approve drafts: ${approveErr.message}`);
    }

    const { error: prodErr } = await db
      .from("source_products")
      .update({ status: "approved" })
      .eq("workspace_id", workspaceId)
      .in("id", approvedProductIds)
      .is("trashed_at", null);

    if (prodErr) {
      throw new Error(`Failed to update approved products: ${prodErr.message}`);
    }
  }

  return {
    approvedProductIds,
    approvedCount: approvedProductIds.length,
    skippedCount: uniqueIds.length - approvedProductIds.length,
  };
}

export interface ResetBuiltRecordsParams {
  productIds?: string[];
  shopProfileId?: string;
}

export interface ResetBuiltRecordsResult {
  resetProductCount: number;
  deletedDrafts: number;
  deletedJobs: number;
  deletedScenes: number;
  deletedPromptPacks: number;
  /** Scene Variant objects removed from storage (or that would be, in dry run). */
  deletedSceneObjects: number;
}

export async function resetBuiltRecords(
  db: Db,
  workspaceId: string,
  params?: ResetBuiltRecordsParams
): Promise<ResetBuiltRecordsResult> {
  let prodQuery = db
    .from("source_products")
    .select("id")
    .eq("workspace_id", workspaceId);

  if (params?.productIds && params.productIds.length > 0) {
    prodQuery = prodQuery.in("id", params.productIds);
  } else if (params?.shopProfileId) {
    prodQuery = prodQuery.eq("shop_profile_id", params.shopProfileId);
  }

  const { data: products, error: prodErr } = await prodQuery;
  if (prodErr) {
    throw new Error(`Failed to resolve target products: ${prodErr.message}`);
  }

  const targetIds = (products || []).map((p: { id: string }) => p.id);
  if (targetIds.length === 0) {
    return {
      resetProductCount: 0,
      deletedDrafts: 0,
      deletedJobs: 0,
      deletedScenes: 0,
      deletedPromptPacks: 0,
      deletedSceneObjects: 0,
    };
  }

  const { count: deletedDrafts, error: draftsErr } = await db
    .from("listing_drafts")
    .delete({ count: "exact" })
    .eq("workspace_id", workspaceId)
    .in("product_id", targetIds);

  if (draftsErr) {
    throw new Error(`Failed to delete listing drafts: ${draftsErr.message}`);
  }

  const { count: deletedJobs, error: jobsErr } = await db
    .from("jobs")
    .delete({ count: "exact" })
    .eq("workspace_id", workspaceId)
    .in("product_id", targetIds);

  if (jobsErr) {
    throw new Error(`Failed to delete jobs: ${jobsErr.message}`);
  }

  // Read the Scene Variant keys before the rows go: nothing points at the
  // objects afterwards, so this is the only chance to delete them.
  const { data: sceneRows, error: sceneKeysErr } = await db
    .from("scene_variants")
    .select("id, product_id, r2_key")
    .eq("workspace_id", workspaceId)
    .in("product_id", targetIds);

  if (sceneKeysErr) {
    throw new Error(`Failed to read scene variants: ${sceneKeysErr.message}`);
  }

  const { count: deletedScenes, error: scenesErr } = await db
    .from("scene_variants")
    .delete({ count: "exact" })
    .eq("workspace_id", workspaceId)
    .in("product_id", targetIds);

  if (scenesErr) {
    throw new Error(`Failed to delete scene variants: ${scenesErr.message}`);
  }

  // Rows first, objects second: a failed object delete only leaves an orphan
  // (reconcile counts it), while the other order could leave rows without images.
  const keysByProduct = new Map<string, string[]>();
  for (const row of sceneRows ?? []) {
    if (!row.r2_key) continue;
    const keys = keysByProduct.get(row.product_id) ?? [];
    keys.push(row.r2_key);
    keysByProduct.set(row.product_id, keys);
  }
  let deletedSceneObjects = 0;
  const storage = getStorageService();
  for (const [productId, keys] of keysByProduct) {
    const res = await deleteProductObjects(storage, {
      workspaceId,
      productId,
      keys,
      reason: "reset",
    });
    deletedSceneObjects += res.deleted;
  }

  const { count: deletedPromptPacks, error: promptPacksErr } = await db
    .from("scene_prompt_packs")
    .delete({ count: "exact" })
    .eq("workspace_id", workspaceId)
    .in("product_id", targetIds);

  if (promptPacksErr) {
    throw new Error(`Failed to delete scene prompt packs: ${promptPacksErr.message}`);
  }

  const { error: updateErr } = await db
    .from("source_products")
    .update({
      edited_photos_ready: false,
      last_synced_at: null,
      status: "draft",
    })
    .eq("workspace_id", workspaceId)
    .in("id", targetIds)
    .is("trashed_at", null);

  if (updateErr) {
    throw new Error(`Failed to reset source products: ${updateErr.message}`);
  }

  return {
    resetProductCount: targetIds.length,
    deletedDrafts: deletedDrafts ?? 0,
    deletedJobs: deletedJobs ?? 0,
    deletedScenes: deletedScenes ?? 0,
    deletedPromptPacks: deletedPromptPacks ?? 0,
    deletedSceneObjects,
  };
}

/**
 * Deletes finished (`completed`, `failed`, `cancelled`) queue jobs for a workspace
 * while preserving active (`queued`, `processing`) jobs and saved drafts/prompt packs.
 */
export async function clearFinishedJobs(
  db: Db,
  workspaceId: string
): Promise<{ deletedCount: number }> {
  const { count, error } = await db
    .from("jobs")
    .delete({ count: "exact" })
    .eq("workspace_id", workspaceId)
    .in("status", ["completed", "failed", "cancelled"]);

  if (error) {
    throw new Error(`Failed to clear finished jobs: ${error.message}`);
  }

  return { deletedCount: count ?? 0 };
}

export interface AuditPolishResult {
  audit: {
    score: number;
    faithfulness: number;
    highTicketTone: number;
    seoAndClarity: number;
    findings: string[];
    polished: boolean;
  };
  draft: ListingDraftRecord | null;
  creditsDeducted: number;
}

const AUDIT_POLISH_GEMINI_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    score: { type: "INTEGER" },
    faithfulness: { type: "INTEGER" },
    highTicketTone: { type: "INTEGER" },
    seoAndClarity: { type: "INTEGER" },
    findings: { type: "ARRAY", items: { type: "STRING" } },
    needsPolish: { type: "BOOLEAN" },
    polishedListing: {
      type: "OBJECT",
      nullable: true,
      properties: {
        title: { type: "STRING" },
        description: { type: "STRING" },
        tags: { type: "ARRAY", minItems: 1, items: { type: "STRING" } },
        category: { type: "STRING" },
        price: { type: "NUMBER", nullable: true },
      },
      required: ["title", "description", "tags", "category", "price"],
    },
  },
  required: [
    "score",
    "faithfulness",
    "highTicketTone",
    "seoAndClarity",
    "findings",
    "needsPolish",
    "polishedListing",
  ],
};

const AUDIT_POLISH_OPENAI_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    score: { type: "integer" },
    faithfulness: { type: "integer" },
    highTicketTone: { type: "integer" },
    seoAndClarity: { type: "integer" },
    findings: { type: "array", items: { type: "string" } },
    needsPolish: { type: "boolean" },
    polishedListing: {
      type: ["object", "null"],
      additionalProperties: false,
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        category: { type: "string" },
        price: { type: ["number", "null"] },
      },
      required: ["title", "description", "tags", "category", "price"],
    },
  },
  required: [
    "score",
    "faithfulness",
    "highTicketTone",
    "seoAndClarity",
    "findings",
    "needsPolish",
    "polishedListing",
  ],
};

const clampScore = (val: unknown): number => {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
};

/**
 * Layer 2 LLM-as-a-Judge & Polish: evaluates a saved listing draft for
 * faithfulness to confirmed specs/evidence, high-ticket buyer tone, and Etsy SEO.
 * When score < 85 or findings exist, saves a polished next draft version.
 */
export async function auditAndPolishListingDraft(
  db: Db,
  workspaceId: string,
  productId: string,
  draftId: string
): Promise<AuditPolishResult> {
  const { data: draftRow, error: draftErr } = await db
    .from("listing_drafts")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .eq("id", draftId)
    .maybeSingle();

  if (draftErr || !draftRow) {
    throw new NotFoundError("Listing draft");
  }
  const sourceDraft = draftRow as ListingDraftRecord;

  const { data: productRow, error: prodErr } = await db
    .from("source_products")
    .select("id, title, specs, description_text, shop_profile_id")
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .maybeSingle();

  if (prodErr || !productRow) {
    throw new NotFoundError("Product");
  }

  let shopProfile: Record<string, unknown> | undefined;
  if (productRow.shop_profile_id) {
    const { data: shop } = await db
      .from("shop_profiles")
      .select("*")
      .eq("id", productRow.shop_profile_id)
      .maybeSingle();
    if (shop) shopProfile = shop as Record<string, unknown>;
  }

  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!geminiKey && !openaiKey) {
    throw new Error("No cloud LLM API key configured for Audit & Polish.");
  }

  const reservationId = await reserveCloudTextCallCredits(db, workspaceId);

  let textResult: VisionTextResult;
  try {
    const systemPrompt =
      "You are a senior High-Ticket Etsy Editor & Faithfulness Auditor. " +
      "Grade listing drafts strictly against confirmed supplier facts and evidence. " +
      "Never invent unconfirmed materials, dimensions, or claims. Keep price strictly null.";

    const userPrompt = [
      `CONFIRMED PRODUCT FACTS:`,
      `- Source Title: ${productRow.title || ""}`,
      `- Specs: ${JSON.stringify(productRow.specs || {}, null, 2)}`,
      productRow.description_text
        ? `- Supplier Description: ${String(productRow.description_text).slice(0, 1200)}`
        : "",
      `- Evidence Ledger: ${JSON.stringify(sourceDraft.evidence || [], null, 2)}`,
      shopProfile
        ? `\nSHOP PROFILE:\n- Voice: ${shopProfile.voice || ""}\n- Banned Language: ${shopProfile.banned_language || ""}\n- Required Policy Footer (${shopProfile.require_policy_footer ? "REQUIRED" : "optional"}): ${shopProfile.policy_footer || ""}`
        : "",
      `\nCURRENT DRAFT (v${sourceDraft.version}):`,
      JSON.stringify(
        {
          title: sourceDraft.title,
          description: sourceDraft.description,
          tags: sourceDraft.tags,
          category: sourceDraft.category,
          price: null,
        },
        null,
        2
      ),
      `\nTASK:`,
      `1. Grade 0-100 on: faithfulness (no unconfirmed claims), highTicketTone (calm architectural/tactile buyer copy, zero AI clichés), seoAndClarity (13 unique multi-word tags <=20 chars not duplicating category segments, non-repetitive <=140-char title front-loaded in first 55 chars, clean 160-char Google/Pinterest description opener, 3+ level leaf category, clear buyer details & policy footer).`,
      `2. List concrete 'findings' (empty array if >=85 and clean).`,
      `3. Set 'needsPolish' = true if score < 85 or findings.length > 0.`,
      `4. When 'needsPolish' is true, output 'polishedListing' fixing all findings while keeping only verified facts, price: null, and any required policy footer.`,
    ]
      .filter(Boolean)
      .join("\n");

    const signal = providerDeadline();
    const errors: string[] = [];
    let resolved: VisionTextResult | null = null;

    if (geminiKey) {
      try {
        resolved = await callGeminiVisionText(geminiKey, {
          systemPrompt,
          prompt: userPrompt,
          images: [],
          temperature: 0.2,
          responseSchema: AUDIT_POLISH_GEMINI_SCHEMA,
          signal,
        });
      } catch (e) {
        errors.push(`Gemini: ${(describeProviderError(e, "Gemini") as Error).message}`);
      }
    }
    if (!resolved && openaiKey) {
      try {
        resolved = await callOpenAiVisionText(openaiKey, {
          systemPrompt,
          prompt: userPrompt,
          images: [],
          temperature: 0.2,
          openAiJsonSchema: {
            name: "copywriting_audit_polish",
            schema: AUDIT_POLISH_OPENAI_SCHEMA,
          },
          signal,
        });
      } catch (e) {
        errors.push(`OpenAI: ${(describeProviderError(e, "OpenAI") as Error).message}`);
      }
    }
    if (!resolved) {
      throw new Error(`Audit & Polish failed. ${errors.join(" | ")}`);
    }
    textResult = resolved;
  } catch (err) {
    await releaseReservation(reservationId);
    throw err;
  }

  const parsed = JSON.parse(stripJsonCodeFences(textResult.text)) as {
    score?: unknown;
    faithfulness?: unknown;
    highTicketTone?: unknown;
    seoAndClarity?: unknown;
    findings?: unknown;
    needsPolish?: unknown;
    polishedListing?: Partial<CopywritingResultDraftV1["listing"]> | null;
  };

  const score = clampScore(parsed.score);
  const faithfulness = clampScore(parsed.faithfulness);
  const highTicketTone = clampScore(parsed.highTicketTone);
  const seoAndClarity = clampScore(parsed.seoAndClarity);
  const findings = Array.isArray(parsed.findings)
    ? parsed.findings.map((f) => String(f).trim()).filter(Boolean)
    : [];

  let savedDraft: ListingDraftRecord | null = null;
  const shouldPolish = Boolean(parsed.needsPolish) && Boolean(parsed.polishedListing);

  if (shouldPolish && parsed.polishedListing) {
    const candidateDraft = sanitizeCloudListingDraft({
      listing: {
        title: String(parsed.polishedListing.title ?? sourceDraft.title),
        description: String(parsed.polishedListing.description ?? sourceDraft.description),
        tags: Array.isArray(parsed.polishedListing.tags)
          ? parsed.polishedListing.tags.map((t) => String(t))
          : sourceDraft.tags,
        category: String(parsed.polishedListing.category ?? sourceDraft.category),
        price: null,
      },
      evidence: sourceDraft.evidence || [],
      inspected_images: sourceDraft.inspected_images || [],
      conflicts: sourceDraft.conflicts || [],
      omitted_fields: sourceDraft.omitted_fields || [],
      warnings: sourceDraft.warnings || [],
      notes: sourceDraft.review_note || undefined,
    });

    const changed =
      candidateDraft.listing.title !== sourceDraft.title ||
      candidateDraft.listing.description !== sourceDraft.description ||
      candidateDraft.listing.category !== sourceDraft.category ||
      JSON.stringify(candidateDraft.listing.tags) !== JSON.stringify(sourceDraft.tags);

    const validationIssues = validateCopywritingDraft(candidateDraft, {
      bannedLanguage:
        typeof shopProfile?.banned_language === "string"
          ? shopProfile.banned_language
          : undefined,
    });
    const hasBlocking = validationIssues.some((i) => i.severity === "blocking");

    if (changed && !hasBlocking) {
      const { data: existingVersions } = await db
        .from("listing_drafts")
        .select("version")
        .eq("workspace_id", workspaceId)
        .eq("product_id", productId)
        .order("version", { ascending: false })
        .limit(1);

      const nextVersion =
        ((existingVersions?.[0]?.version as number | undefined) ?? sourceDraft.version) + 1;
      const noteSummary =
        findings.length > 0 ? ` · Polished: ${findings.slice(0, 3).join("; ")}` : " · Polished";

      const { data: inserted, error: insertErr } = await db
        .from("listing_drafts")
        .insert({
          product_id: productId,
          workspace_id: workspaceId,
          version: nextVersion,
          parent_draft_id: sourceDraft.id,
          title: candidateDraft.listing.title,
          description: candidateDraft.listing.description,
          tags: candidateDraft.listing.tags,
          category: candidateDraft.listing.category,
          evidence: sourceDraft.evidence || [],
          inspected_images: sourceDraft.inspected_images || [],
          conflicts: sourceDraft.conflicts || [],
          omitted_fields: sourceDraft.omitted_fields || [],
          warnings: sourceDraft.warnings || [],
          validation_issues: validationIssues as unknown as NonNullable<Json>,
          review_status: "needs_review",
          review_note: `AI Judge ${score}/100${noteSummary}`.slice(0, 300),
        })
        .select("*")
        .single();

      if (!insertErr && inserted) {
        savedDraft = inserted as ListingDraftRecord;
      }
    }
  }

  const estimatedUsdCost = calculateTokenUsdCost(textResult.usage.model, textResult.usage);
  let creditsDeducted = 0;
  try {
    const settled = await settleReservation(getCreditSettlementDb(), reservationId, {
      actualCredits: usdToCredits(estimatedUsdCost),
      productId,
      provider: textResult.usage.model,
      estimatedUsdCost,
      metadata: {
        kind: "audit_polish",
        draft_id: draftId,
        score,
        polished: Boolean(savedDraft),
      },
    });
    creditsDeducted = settled.actual_deducted;
  } catch (settleErr) {
    console.error(`[copywriting] audit-polish credit settlement failed:`, settleErr);
  }

  return {
    audit: {
      score,
      faithfulness,
      highTicketTone,
      seoAndClarity,
      findings,
      polished: Boolean(savedDraft),
    },
    draft: savedDraft,
    creditsDeducted,
  };
}
