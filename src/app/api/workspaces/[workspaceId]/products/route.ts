import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { listSourceProducts } from "@/services/ingest-service";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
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
