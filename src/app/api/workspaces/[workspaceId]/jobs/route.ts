import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  CloudCopyJobFailedError,
  enqueueCopywritingJob,
  listJobs,
} from "@/services/copywriting-service";
import {
  InsufficientCreditsError,
  TrialQuotaExceededError,
} from "@/services/errors";
import type { JobStatus } from "@/lib/domain/contracts";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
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
    if (err instanceof CloudCopyJobFailedError) {
      return NextResponse.json(
        { ok: false, error: err.message, job: err.job },
        { status: err.status }
      );
    }
    if (
      err instanceof InsufficientCreditsError ||
      (err instanceof Error && err.name === "InsufficientCreditsError")
    ) {
      return NextResponse.json(
        {
          error: "Insufficient credits",
          code: "INSUFFICIENT_CREDITS",
          settingsUrl: "/settings",
        },
        { status: 402 }
      );
    }
    if (
      err instanceof TrialQuotaExceededError ||
      (err instanceof Error && err.name === "TrialQuotaExceededError")
    ) {
      const trialErr = err as TrialQuotaExceededError;
      return NextResponse.json(
        {
          error: trialErr.message,
          code: "TRIAL_QUOTA_EXCEEDED",
          used: trialErr.used ?? 10,
          limit: trialErr.limit ?? 10,
          settingsUrl: "/settings",
        },
        { status: 402 }
      );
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

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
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
