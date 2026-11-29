import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getJobById, getJobContext, reclaimStaleJobs } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; jobId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const url = new URL(request.url);
    const withContext = url.searchParams.get("context") === "true";

    if (withContext) {
      const context = await getJobContext(authCtx.client, params.jobId);
      return NextResponse.json({ ok: true, context });
    }

    // Studio polls this endpoint, so apply the job lease here too.
    await reclaimStaleJobs(authCtx.client, params.workspaceId);
    const job = await getJobById(authCtx.client, params.jobId);
    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
