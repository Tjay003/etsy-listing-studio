import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getJobById, updateJobProgress } from "@/services/copywriting-service";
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

    const body = await request.json();

    if (!body.stage || body.percent === undefined || !body.message) {
      return NextResponse.json(
        { error: "stage, percent, and message are required" },
        { status: 400 }
      );
    }

    const percent = Number(body.percent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      return NextResponse.json(
        { error: "percent must be a finite number between 0 and 100" },
        { status: 400 }
      );
    }

    const job = await updateJobProgress(
      authCtx.client,
      params.jobId,
      body.stage,
      percent,
      body.message
    );

    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
