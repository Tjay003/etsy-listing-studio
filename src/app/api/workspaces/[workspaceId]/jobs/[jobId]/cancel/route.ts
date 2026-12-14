import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { cancelJob, getJobById } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string; jobId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const existingJob = await getJobById(authCtx.client, params.jobId);

    if (existingJob.workspace_id !== params.workspaceId) {
      return NextResponse.json(
        { error: "Unauthorized: job does not belong to workspace" },
        { status: 403 }
      );
    }

    const job = await cancelJob(authCtx.client, params.jobId);
    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
