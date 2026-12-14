import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { failJob, getJobById } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";
import { ForbiddenError } from "@/services/errors";

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string; jobId: string }> }
) {
  const params = await props.params;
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
      attempt?: unknown;
    };
    // Only a processing job (of the worker's own attempt, when sent) is failed; otherwise 409.
    const attempt = Number.isInteger(body.attempt) ? (body.attempt as number) : undefined;
    const job = await failJob(
      authCtx.client,
      params.jobId,
      String(body.error || "Job failed"),
      { attempt }
    );

    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
