import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { failJob, getJobById } from "@/services/copywriting-service";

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
      throw new Error("Unauthorized workspace access");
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
