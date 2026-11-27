import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { completeJob, getJobById } from "@/services/copywriting-service";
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
      throw new Error("Unauthorized workspace access");
    }

    const body = await request.json();

    if (job.kind === "scene.prompts") {
      if (job.status !== "processing") {
        throw new Error("Only a processing job can be completed.");
      }

      const sceneBody = body as ScenePromptCompleteBody;
      let manifest = sceneBody.manifest;
      let fallbackRefId: string | null = sceneBody.flowReferenceImageId ?? null;

      const needsServerManifest =
        !manifest ||
        !fallbackRefId ||
        (Array.isArray(sceneBody.prompts) &&
          sceneBody.prompts.some((item) => item.referenceImageId == null));

      if (needsServerManifest) {
        const [{ data: prodRow }, { data: imgRows }] = await Promise.all([
          authCtx.client
            .from("source_products")
            .select("reference_image_id")
            .eq("id", job.product_id)
            .maybeSingle(),
          authCtx.client
            .from("product_images")
            .select("id, role, sort_index")
            .eq("workspace_id", job.workspace_id)
            .eq("product_id", job.product_id)
            .order("sort_index", { ascending: true }),
        ]);

        const prodRefId = (prodRow?.reference_image_id as string | null) ?? null;
        if (!fallbackRefId) {
          fallbackRefId = prodRefId;
        }
        if (!manifest && imgRows && imgRows.length > 0) {
          const sorted = sortImagesForEvidenceSheet(
            imgRows as Array<{ id: string; role?: string | null; sort_index?: number | null }>,
            prodRefId
          );
          manifest = {
            images: sorted.map((img, idx) => ({
              position: idx + 1,
              id: img.id,
              role: (img.role as "main" | "variation" | "description") || "main",
              reference: img.id === prodRefId,
            })),
          };
        }
      }

      const flowReferenceImageId =
        sceneBody.flowReferenceImageId != null
          ? sceneBody.flowReferenceImageId
          : manifest && typeof sceneBody.flowTileNumber === "number"
          ? resolveTileToImageId(manifest, sceneBody.flowTileNumber) ?? fallbackRefId
          : fallbackRefId;

      const prompts: ScenePromptPackItem[] = Array.isArray(sceneBody.prompts)
        ? sceneBody.prompts.map((item) => ({
            ...item,
            referenceImageId:
              item.referenceImageId != null
                ? item.referenceImageId
                : manifest && typeof item.tileNumber === "number"
                ? resolveTileToImageId(manifest, item.tileNumber) ?? fallbackRefId
                : fallbackRefId,
          }))
        : [];

      const pack = await saveScenePromptPack(authCtx.client, {
        workspaceId: job.workspace_id,
        productId: job.product_id,
        jobId: job.id,
        analysis: sceneBody.analysis ?? null,
        flowPrompt: String(sceneBody.flowPrompt || ""),
        flowReferenceImageId,
        prompts,
      });

      const now = new Date().toISOString();
      const { data: updatedJob, error: jobUpdateErr } = await authCtx.client
        .from("jobs")
        .update({
          status: "completed",
          finished_at: now,
          progress_stage: "completed",
          progress_percent: 100,
          progress_message: "I2I prompt pack saved.",
          updated_at: now,
        })
        .eq("id", params.jobId)
        .select()
        .single();

      if (jobUpdateErr || !updatedJob) {
        throw new Error(
          `Failed to complete scene.prompts job: ${jobUpdateErr?.message}`
        );
      }

      return NextResponse.json({ ok: true, pack, job: updatedJob });
    }

    const result = await completeJob(
      authCtx.client,
      params.jobId,
      body as CopywritingResultDraftV1
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    const status =
      msg.includes("Authentication") || msg.includes("token")
        ? 401
        : msg.includes("Unauthorized")
        ? 403
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
