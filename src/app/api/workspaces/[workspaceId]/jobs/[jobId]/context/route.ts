import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  buildCopywritingPrompt,
  buildTileZoomGuidance,
  COPYWRITING_SYSTEM_PROMPT,
} from "@/lib/copywriting/prompts";
import { getJobById, getJobContext } from "@/services/copywriting-service";
import { buildScenePromptPackInstruction } from "@/services/scene-prompt-service";
import { toHttpError } from "@/lib/http-errors";
import { ForbiddenError } from "@/services/errors";

const COPYWRITING_RESPONSE_RULES =
  "Inspect the contact sheet image with your file-reading tool. Respond with ONLY the strict CopywritingResultDraftV1 JSON object, no prose and no markdown fences.";

const SCENE_RESPONSE_RULES =
  "Respond with ONLY the strict JSON object, no prose and no markdown fences.";

export async function GET(
  request: Request,
  props: { params: Promise<{ workspaceId: string; jobId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId, {
      allowWorkerToken: true,
    });
    const job = await getJobById(authCtx.client, params.jobId);
    if (job.workspace_id !== params.workspaceId) {
      throw new ForbiddenError("Unauthorized workspace access");
    }

    const context = await getJobContext(authCtx.client, params.jobId);

    const manifestImages = context.evidenceSheet?.manifest?.images ?? [];
    const pinnedSizingTiles = manifestImages
      .filter((img) => img.sizing)
      .map((img) => img.position);
    const tileZoomGuidance = buildTileZoomGuidance({
      tileCount: manifestImages.length,
      pinnedSizingTiles,
      tilesDir: "./tiles",
    });

    const isSceneJob = job.kind === "scene.prompts";
    const serverPrompt = isSceneJob
      ? buildScenePromptPackInstruction({
          productTitle: context.product.title || "Handmade Artisan Product",
          specs: context.product.specs || {},
          supplierDescription: context.product.description_text,
          sceneDesignTheme: context.shopProfile?.scene_design_theme,
          brandProfile: context.shopProfile?.brand_profile,
          sceneSlots: context.shopProfile?.scene_slots,
          siblingScenes: context.siblingContext?.scenes,
          sheetPath: "./contact-sheet.jpg",
          tileZoomGuidance,
        })
      : `${COPYWRITING_SYSTEM_PROMPT}\n\n${buildCopywritingPrompt({
          productTitle: context.product.title || "Handmade Artisan Product",
          specs: context.product.specs || {},
          supplierDescription: context.product.description_text,
          shopProfile: context.shopProfile,
          instruction: job.instruction || undefined,
          isTweak: job.kind === "copywriting.tweak",
          parentDraft: context.parentDraft,
          targetFields: job.target_fields || [],
          tileZoomGuidance,
          siblingDrafts: context.siblingContext?.drafts,
        })}\n\nThe contact sheet image is at: ./contact-sheet.jpg\n${COPYWRITING_RESPONSE_RULES}\n`;

    const responseRules = isSceneJob ? SCENE_RESPONSE_RULES : COPYWRITING_RESPONSE_RULES;

    const serializedContext = {
      ...context,
      serverPrompt,
      responseRules,
      evidenceSheet: context.evidenceSheet
        ? {
            contactSheetBase64:
              context.evidenceSheet.contactSheetBuffer.toString("base64"),
            mimeType: context.evidenceSheet.mimeType,
            width: context.evidenceSheet.width,
            height: context.evidenceSheet.height,
            manifest: context.evidenceSheet.manifest,
          }
        : undefined,
    };

    return NextResponse.json({ ok: true, context: serializedContext });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
