import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  clearFinishedJobs,
  CloudCopyJobFailedError,
  enqueueCopywritingJob,
  listJobs,
} from "@/services/copywriting-service";
import type { JobStatus } from "@/lib/domain/contracts";
import { toHttpError } from "@/lib/http-errors";

// Provider calls / ZIP builds can take minutes; provider fetches time out
// at 240 s (src/lib/provider-timeout.ts) so the job fails before this limit.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json();

    if (!body.productId) {
      return NextResponse.json(
        { error: "productId is required" },
        { status: 400 }
      );
    }

    const job = await enqueueCopywritingJob(authCtx.client, params.workspaceId, {
      productId: body.productId,
      kind: body.kind,
      instruction: body.instruction,
      targetFields: body.targetFields,
      parentDraftId: body.parentDraftId,
      forceDirectApi: body.mode === "cloud",
    });

    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    // Match by name too: typed errors can cross bundle boundaries.
    if (
      err instanceof CloudCopyJobFailedError ||
      (err instanceof Error && err.name === "CloudCopyJobFailedError")
    ) {
      return cloudCopyFailureResponse(err as CloudCopyJobFailedError);
    }
    return toHttpError(err);
  }
}

/**
 * A failed Cloud copy job. Validation messages (422) are user-facing and
 * returned as is; provider and database text is logged, never returned.
 */
function cloudCopyFailureResponse(err: CloudCopyJobFailedError): NextResponse {
  const status = err.status ?? 500;
  if (status === 422) {
    return NextResponse.json({ ok: false, error: err.message, job: err.job }, { status });
  }
  console.error(`[jobs] Cloud copy job ${err.job?.id ?? "?"} failed:`, err.message, err.cause);
  const error =
    status === 502
      ? "The Cloud copy provider failed. Please try again."
      : "The Cloud copy job failed. Please try again.";
  return NextResponse.json(
    { ok: false, error, job: err.job ? { ...err.job, error } : null },
    { status }
  );
}

export async function GET(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const url = new URL(request.url);

    const status = (url.searchParams.get("status") || undefined) as
      | JobStatus
      | undefined;
    const productId = url.searchParams.get("productId") || undefined;

    const jobs = await listJobs(authCtx.client, params.workspaceId, {
      status,
      productId,
    });

    return NextResponse.json({ ok: true, jobs });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

export async function DELETE(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const { deletedCount } = await clearFinishedJobs(
      authCtx.client,
      params.workspaceId
    );
    return NextResponse.json({ ok: true, deletedCount });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
