import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { listSourceProducts } from "@/services/ingest-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const url = new URL(request.url);

    const shopProfileId =
      url.searchParams.get("shopProfileId") || authCtx.activeShopId;
    const search = url.searchParams.get("search") || undefined;
    const status = url.searchParams.get("status") || undefined;

    if (!shopProfileId) {
      return NextResponse.json(
        { error: "shopProfileId is required" },
        { status: 400 }
      );
    }

    const products = await listSourceProducts(authCtx.client, {
      workspaceId: params.workspaceId,
      shopProfileId,
      search,
      status,
    });

    return NextResponse.json({ ok: true, products });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
