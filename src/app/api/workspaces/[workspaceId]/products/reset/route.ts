import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { resetBuiltRecords } from "@/services/copywriting-service";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => ({}));

    const productIds = Array.isArray(body?.productIds)
      ? body.productIds.filter((id: unknown): id is string => typeof id === "string")
      : undefined;
    const shopProfileId =
      typeof body?.shopProfileId === "string" ? body.shopProfileId : undefined;

    const result = await resetBuiltRecords(authCtx.client, params.workspaceId, {
      productIds,
      shopProfileId,
    });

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
