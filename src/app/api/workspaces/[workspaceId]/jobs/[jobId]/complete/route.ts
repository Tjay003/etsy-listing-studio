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
import type { EvidenceSheetResult } from "@/services/evidence-sheet";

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
      const manifest = sceneBody.manifest;
      const flowReferenceImageId =
        sceneBody.flowReferenceImageId !== undefined
          ? sceneBody.flowReferenceImageId
          : manifest && typeof sceneBody.flowTileNumber === "number"
          ? resolveTileToImageId(manifest, sceneBody.flowTileNumber)
          : null;

      const prompts: ScenePromptPackItem[] = Array.isArray(sceneBody.prompts)
        ? sceneBody.prompts.map((item) => ({
            ...item,
            referenceImageId:
              item.referenceImageId !== undefined
                ? item.referenceImageId
                : manifest && typeof item.tileNumber === "number"
                ? resolveTileToImageId(manifest, item.tileNumber)
                : null,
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
