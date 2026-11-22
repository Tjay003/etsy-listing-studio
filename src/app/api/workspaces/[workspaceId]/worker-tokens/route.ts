import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  createWorkerToken,
  listWorkerTokens,
} from "@/services/worker-token-service";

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

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const tokens = await listWorkerTokens(authCtx.client, params.workspaceId);
    return NextResponse.json({ ok: true, tokens });
  } catch (err: unknown) {
    return errorResponse(err);
  }
}

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    let label = "Local CLI Worker";
    try {
      const body = (await request.json()) as { label?: unknown };
      if (typeof body?.label === "string" && body.label.trim().length > 0) {
        label = body.label.trim();
      }
    } catch {
      // Allow empty or non-JSON body to fall back to default label
    }

    const { token, rawToken } = await createWorkerToken(
      authCtx.client,
      params.workspaceId,
      label
    );
    return NextResponse.json({ ok: true, token, rawToken }, { status: 201 });
  } catch (err: unknown) {
    return errorResponse(err);
  }
}
