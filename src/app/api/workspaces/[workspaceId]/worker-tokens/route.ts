import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  createWorkerToken,
  listWorkerTokens,
} from "@/services/worker-token-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const tokens = await listWorkerTokens(authCtx.client, params.workspaceId);
    return NextResponse.json({ ok: true, tokens });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    let label = "Local CLI Worker";
    let body: { label?: unknown } | null = null;
    try {
      body = (await request.json()) as { label?: unknown };
    } catch {
      // Allow empty or non-JSON body to fall back to default label
    }

    if (typeof body?.label === "string") {
      const trimmed = body.label.trim();
      if (trimmed.length > 80) {
        return NextResponse.json(
          { error: "label must be 80 characters or fewer" },
          { status: 400 }
        );
      }
      if (trimmed.length > 0) {
        label = trimmed;
      }
    }

    const { token, rawToken } = await createWorkerToken(
      authCtx.client,
      params.workspaceId,
      label
    );
    return NextResponse.json({ ok: true, token, rawToken }, { status: 201 });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
