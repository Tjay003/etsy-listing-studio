import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { completeJob } from "@/services/copywriting-service";
import type { CopywritingResultDraftV1 } from "@/lib/domain/contracts";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; jobId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = (await request.json()) as CopywritingResultDraftV1;

    const result = await completeJob(authCtx.client, params.jobId, body);
    return NextResponse.json({ ok: true, ...result });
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
