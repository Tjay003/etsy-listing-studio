import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { resetBuiltRecords } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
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
    return toHttpError(err);
  }
}
