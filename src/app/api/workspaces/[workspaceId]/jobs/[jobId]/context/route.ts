import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { buildCopywritingPrompt, COPYWRITING_SYSTEM_PROMPT } from "@/lib/copywriting/prompts";
import { getJobById, getJobContext } from "@/services/copywriting-service";
import { buildScenePromptPackInstruction } from "@/services/scene-prompt-service";

const COPYWRITING_RESPONSE_RULES =
  "Inspect the contact sheet image with your file-reading tool. Respond with ONLY the strict CopywritingResultDraftV1 JSON object, no prose and no markdown fences.";

const SCENE_RESPONSE_RULES =
  "Respond with ONLY the strict JSON object, no prose and no markdown fences.";

export async function GET(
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

    const context = await getJobContext(authCtx.client, params.jobId);

    const isSceneJob = job.kind === "scene.prompts";
    const serverPrompt = isSceneJob
      ? buildScenePromptPackInstruction({
          productTitle: context.product.title || "Handmade Artisan Product",
          specs: context.product.specs || {},
          supplierDescription: context.product.description_text,
          sceneDesignTheme: context.shopProfile?.scene_design_theme,
          sceneSlots: context.shopProfile?.scene_slots,
          sheetPath: "./contact-sheet.jpg",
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
