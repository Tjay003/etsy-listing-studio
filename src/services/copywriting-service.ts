import type { Db } from "./errors";
import {
  ConflictError,
  DraftValidationError,
  InsufficientCreditsError,
  NotFoundError,
  TrialQuotaExceededError,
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
import { describeProviderError, providerDeadline } from "@/lib/provider-timeout";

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
}

export async function consumeWorkspaceTrialQuota(
  db: Db,
  workspaceId: string
): Promise<{ allowed: boolean; used: number; limit: number }> {
  if (typeof (db as { rpc?: unknown }).rpc === "function") {
    const { data, error } = await db.rpc("consume_workspace_trial_listing", {
      p_workspace_id: workspaceId,
    });

    if (error) {
      throw new Error(error.message);
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== "boolean") {
      throw new Error("Invalid response from consume_workspace_trial_listing RPC");
    }

    const used = Number(row.used ?? 0);
    const limit = Number(row.trial_limit ?? row.limit ?? 10);
    if (!row.allowed) {
      throw new TrialQuotaExceededError(used, limit);
    }
    return { allowed: true, used, limit };
  }

  // Fallback for unit-test mocks without consume_workspace_trial_listing RPC
  const { data: ws } = await db
    .from("workspaces")
    .select("trial_listings_used, trial_listings_limit")
    .eq("id", workspaceId)
    .maybeSingle();

  if (
    !ws ||
    ws.trial_listings_used === undefined ||
    ws.trial_listings_used === null
  ) {
    return { allowed: true, used: 0, limit: 10 };
  }

  const used = Number(ws.trial_listings_used);
  const limit = Number(ws.trial_listings_limit ?? 10);

  if (used >= limit) {
    throw new TrialQuotaExceededError(used, limit);
  }

  await db
    .from("workspaces")
    .update({ trial_listings_used: used + 1 })
    .eq("id", workspaceId);

  return { allowed: true, used: used + 1, limit };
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
    p_workspace_id: workspaceId ?? null,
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
    .eq("id", job.product_id)
    .maybeSingle();

  if (prodErr || !product) {
    throw new NotFoundError("Product for job");
  }

  const { data: shopProfile } = await db
    .from("shop_profiles")
    .select("*")
    .eq("id", product.shop_profile_id)
    .maybeSingle();

  const { data: images } = await db
    .from("product_images")
    .select("*")
    .eq("product_id", product.id)
    .order("sort_index", { ascending: true });

  let parentDraft: ListingDraftRecord | null = null;
  if (job.parent_draft_id) {
    const { data: pDraft } = await db
      .from("listing_drafts")
      .select("*")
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
    });
  } catch (err) {
    // If image fetching fails, continue without evidenceSheet
  }

  return {
    job,
    product,
    shopProfile: shopProfile || {},
    images: images || [],
    parentDraft,
    evidenceSheet,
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
      evidence: parent.evidence || [],
      inspected_images: parent.inspected_images || [],
      conflicts: parent.conflicts || [],
      omitted_fields: parent.omitted_fields || [],
      warnings: parent.warnings || [],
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
    },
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
  let usage: VisionUsage;
  let productId: string;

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
    const generatedDraft = generated.draft;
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
    const validated = await validateJobCompletion(db, context.job, generatedDraft);

    stage = "save";
    saved = await saveJobCompletion(db, validated);
  } catch (err) {
    await releaseReservation(reservationId);

    let failedJob: JobRecord;
    try {
      failedJob = await failJob(db, jobId, shortErrorMessage(err));
    } catch (failErr) {
      console.error(`[copywriting] could not mark job ${jobId} failed:`, failErr);
      throw err;
    }

    const status =
      err instanceof DraftValidationError ? 422 : stage === "provider" ? 502 : 500;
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

type VisionImage = { mimeType: string; data: string };

function parseDraftJson(text: string): CopywritingResultDraftV1 {
  const parsed = JSON.parse(text);
  if (!parsed?.listing) throw new Error("Model response did not contain a listing.");
  return parsed as CopywritingResultDraftV1;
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

async function callGeminiVision(
  apiKey: string,
  prompt: string,
  images: VisionImage[],
  signal: AbortSignal
): Promise<VisionGenerationResult> {
  const model = getGeminiCopyModel();
  const parts: any[] = [
    { text: prompt },
    ...images.map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.data } })),
  ];
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: COPYWRITING_SYSTEM_PROMPT }] },
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
      }),
      signal,
    }
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const json = await response.json();
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Empty response.");
  const meta = json.usageMetadata ?? {};
  const promptTokens = Number(meta.promptTokenCount ?? 0);
  const outputTokens = Number(meta.candidatesTokenCount ?? 0);
  const thinkingTokens = Number(meta.thoughtsTokenCount ?? 0);
  return {
    draft: parseDraftJson(text),
    usage: {
      model,
      promptTokens,
      outputTokens,
      thinkingTokens,
      estimatedUsdCost: calculateTokenUsdCost(model, {
        promptTokens,
        outputTokens,
        thinkingTokens,
      }),
    },
  };
}

async function callOpenAiVision(
  apiKey: string,
  prompt: string,
  images: VisionImage[],
  signal: AbortSignal
): Promise<VisionGenerationResult> {
  const model = process.env.OPENAI_COPY_MODEL || "gpt-4.1-mini";
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: COPYWRITING_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            ...images.map((i) => ({
              type: "image_url",
              image_url: { url: `data:${i.mimeType};base64,${i.data}` },
            })),
          ],
        },
      ],
    }),
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const json = await response.json();
  const text = json.choices?.[0]?.message?.content;
  if (!text) throw new Error("Empty response.");
  const usage = json.usage ?? {};
  const promptTokens = Number(usage.prompt_tokens ?? 0);
  const outputTokens = Number(usage.completion_tokens ?? 0);
  return {
    draft: parseDraftJson(text),
    usage: {
      model,
      promptTokens,
      outputTokens,
      thinkingTokens: 0,
      estimatedUsdCost: calculateTokenUsdCost(model, {
        promptTokens,
        outputTokens,
      }),
    },
  };
}

async function generateCopywritingDraftWithVision(
  context: JobContext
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
    const prompt = buildCopywritingPrompt({
      productTitle,
      specs,
      supplierDescription: context.product.description_text,
      shopProfile: context.shopProfile,
      instruction: context.job.instruction || undefined,
      isTweak,
      parentDraft: context.parentDraft,
      targetFields,
    });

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

export interface ResetBuiltRecordsParams {
  productIds?: string[];
  shopProfileId?: string;
}

export interface ResetBuiltRecordsResult {
  resetProductCount: number;
  deletedDrafts: number;
  deletedJobs: number;
  deletedScenes: number;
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

  const { count: deletedScenes, error: scenesErr } = await db
    .from("scene_variants")
    .delete({ count: "exact" })
    .eq("workspace_id", workspaceId)
    .in("product_id", targetIds);

  if (scenesErr) {
    throw new Error(`Failed to delete scene variants: ${scenesErr.message}`);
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
  };
}
