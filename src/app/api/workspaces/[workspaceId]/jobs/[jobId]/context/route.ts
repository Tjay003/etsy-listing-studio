import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getJobById, getJobContext } from "@/services/copywriting-service";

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
    const serializedContext = {
      ...context,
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
