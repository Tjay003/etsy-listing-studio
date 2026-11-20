import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { cancelJob, getJobById } from "@/services/copywriting-service";
import { NotFoundError } from "@/services/errors";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; jobId: string } }
) {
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
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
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
