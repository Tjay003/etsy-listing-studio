import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { revokeWorkerToken } from "@/services/worker-token-service";

function errorResponse(err: unknown) {
  const msg = err instanceof Error ? err.message : "Internal server error";
  const status = msg.includes("not found")
    ? 404
    : msg.includes("Authentication") || msg.includes("authentication token")
    ? 401
    : msg.includes("Unauthorized")
    ? 403
    : 500;
  return NextResponse.json({ error: msg }, { status });
}

export async function DELETE(
  request: Request,
  { params }: { params: { workspaceId: string; tokenId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    await revokeWorkerToken(authCtx.client, params.workspaceId, params.tokenId);
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return errorResponse(err);
  }
}
