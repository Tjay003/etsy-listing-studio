import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getJobById, getJobContext, reclaimIfStale } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(
  request: Request,
  props: { params: Promise<{ workspaceId: string; jobId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const url = new URL(request.url);
    const withContext = url.searchParams.get("context") === "true";

    if (withContext) {
      const context = await getJobContext(authCtx.client, params.jobId);
      return NextResponse.json({ ok: true, context });
    }

    // Studio polls this endpoint: apply the job lease only when this job is a
    // stale processing job, and never fail the poll if reclaiming errors.
    let job = await getJobById(authCtx.client, params.jobId);
    if (await reclaimIfStale(authCtx.client, params.workspaceId, [job])) {
      job = await getJobById(authCtx.client, params.jobId);
    }
    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
