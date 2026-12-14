import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getWorkerPresence } from "@/services/worker-token-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const presence = await getWorkerPresence(authCtx.client, params.workspaceId);
    return NextResponse.json({ ok: true, presence });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
