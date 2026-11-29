import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  claimJobCompletion,
  completeJob,
  getJobById,
  releaseJobCompletion,
  type JobRecord,
} from "@/services/copywriting-service";
import {
  resolveTileToImageId,
  saveScenePromptPack,
} from "@/services/scene-prompt-service";
import type {
  CopywritingResultDraftV1,
  ScenePromptOutput,
  ScenePromptPackItem,
} from "@/lib/domain/contracts";
import {
  sortImagesForEvidenceSheet,
  type EvidenceSheetResult,
} from "@/services/evidence-sheet";
import { toHttpError } from "@/lib/http-errors";
import { ConflictError, ForbiddenError, type Db } from "@/services/errors";

interface ScenePromptCompleteBody {
  analysis?: ScenePromptOutput["analysis"] | null;
  flowPrompt?: string;
  flowTileNumber?: number;
  flowReferenceImageId?: string | null;
  prompts?: Array<ScenePromptPackItem & { tileNumber?: number }>;
  manifest?: Pick<EvidenceSheetResult["manifest"], "images">;
}

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; jobId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId, {
      allowWorkerToken: true,
    });
    const job = await getJobById(authCtx.client, params.jobId);
    if (job.workspace_id !== params.workspaceId) {
      throw new ForbiddenError("Unauthorized workspace access");
    }

    const body = await request.json();

    if (job.kind === "scene.prompts") {
      return await completeScenePromptJob(
        authCtx.client,
        job,
        body as ScenePromptCompleteBody
      );
    }

    const result = await completeJob(
      authCtx.client,
      params.jobId,
      body as CopywritingResultDraftV1
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

/**
 * Claims the job first so a worker retry cannot save a second pack: a job that
 * is already completed returns its saved pack, any other status is a 409.
 */
async function completeScenePromptJob(
  db: Db,
  job: JobRecord,
  sceneBody: ScenePromptCompleteBody
): Promise<NextResponse> {
  const claimed = await claimJobCompletion(db, job.id, "I2I prompt pack saved.");
  if (!claimed) {
    const current = await getJobById(db, job.id);
    if (current.status === "completed") {
      const { data: existingPack } = await db
        .from("scene_prompt_packs")
        .select("*")
        .eq("job_id", job.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existingPack) {
        return NextResponse.json({ ok: true, pack: existingPack, job: current });
      }
    }
    throw new ConflictError(
      `Job is ${current.status}; only a processing job can be completed.`
    );
  }

  try {
    const pack = await saveScenePromptPack(db, {
      workspaceId: job.workspace_id,
      productId: job.product_id,
      jobId: job.id,
      analysis: sceneBody.analysis ?? null,
      flowPrompt: String(sceneBody.flowPrompt || ""),
      ...(await resolveReferenceImageIds(db, job, sceneBody)),
    });
    return NextResponse.json({ ok: true, pack, job: claimed });
  } catch (err) {
    try {
      await releaseJobCompletion(db, job.id);
    } catch (releaseErr) {
      console.error(`[jobs] could not release completion of job ${job.id}:`, releaseErr);
    }
    throw err;
  }
}

/**
 * Resolves each prompt's reference image (explicit id, else tile number, else
 * the fallback). Any id that is not one of the Source Product's own images is
 * replaced by the product's reference image.
 */
async function resolveReferenceImageIds(
  db: Db,
  job: JobRecord,
  sceneBody: ScenePromptCompleteBody
): Promise<{ flowReferenceImageId: string | null; prompts: ScenePromptPackItem[] }> {
  const [{ data: prodRow }, { data: imgRows }] = await Promise.all([
    db
      .from("source_products")
      .select("reference_image_id")
      .eq("id", job.product_id)
      .maybeSingle(),
    db
      .from("product_images")
      .select("id, role, sort_index")
      .eq("workspace_id", job.workspace_id)
      .eq("product_id", job.product_id)
      .order("sort_index", { ascending: true }),
  ]);

  const images = (imgRows ?? []) as Array<{
    id: string;
    role?: string | null;
    sort_index?: number | null;
  }>;
  const ownIds = new Set(images.map((img) => img.id));
  const prodRefId = (prodRow?.reference_image_id as string | null) ?? null;
  const own = (id: string | null | undefined): string | null =>
    id != null && ownIds.has(id) ? id : prodRefId;

  let manifest = sceneBody.manifest;
  if (!manifest && images.length > 0) {
    const sorted = sortImagesForEvidenceSheet(images, prodRefId);
    manifest = {
      images: sorted.map((img, idx) => ({
        position: idx + 1,
        id: img.id,
        role: (img.role as "main" | "variation" | "description") || "main",
        reference: img.id === prodRefId,
      })),
    };
  }

  const fallbackRefId = own(sceneBody.flowReferenceImageId);
  const resolve = (id: string | null | undefined, tileNumber: number | undefined) =>
    own(
      id != null
        ? id
        : manifest && typeof tileNumber === "number"
        ? resolveTileToImageId(manifest, tileNumber) ?? fallbackRefId
        : fallbackRefId
    );

  return {
    flowReferenceImageId: resolve(sceneBody.flowReferenceImageId, sceneBody.flowTileNumber),
    prompts: Array.isArray(sceneBody.prompts)
      ? sceneBody.prompts.map((item) => ({
          ...item,
          referenceImageId: resolve(item.referenceImageId, item.tileNumber),
        }))
      : [],
  };
}
