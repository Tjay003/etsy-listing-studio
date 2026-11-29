import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { failJob, getJobById } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";
import { ForbiddenError } from "@/services/errors";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; jobId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId, {
      allowWorkerToken: true,
    });
    const existing = await getJobById(authCtx.client, params.jobId);
    if (existing.workspace_id !== params.workspaceId) {
      throw new ForbiddenError("Unauthorized workspace access");
    }

    const body = (await request.json().catch(() => ({}))) as {
      error?: unknown;
    };
    const job = await failJob(
      authCtx.client,
      params.jobId,
      String(body.error || "Job failed")
    );

    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
