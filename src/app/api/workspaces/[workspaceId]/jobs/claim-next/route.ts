import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { claimNextJob } from "@/services/copywriting-service";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId, {
      allowWorkerToken: true,
    });
    const job = await claimNextJob(authCtx.client, params.workspaceId);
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
