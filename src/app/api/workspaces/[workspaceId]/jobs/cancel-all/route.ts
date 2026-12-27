import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { cancelQueuedJobs } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const result = await cancelQueuedJobs(authCtx.client, params.workspaceId);
    return NextResponse.json({
      ok: true,
      cancelledCount: result.cancelledCount,
      jobs: result.jobs,
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
