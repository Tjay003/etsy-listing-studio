import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { revokeWorkerToken } from "@/services/worker-token-service";
import { toHttpError } from "@/lib/http-errors";

export async function DELETE(
  request: Request,
  props: { params: Promise<{ workspaceId: string; tokenId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    await revokeWorkerToken(authCtx.client, params.workspaceId, params.tokenId);
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
