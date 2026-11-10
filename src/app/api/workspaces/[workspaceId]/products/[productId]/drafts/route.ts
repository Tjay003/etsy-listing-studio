import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getListingDrafts } from "@/services/copywriting-service";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const drafts = await getListingDrafts(
      authCtx.client,
      params.workspaceId,
      params.productId
    );
    return NextResponse.json({ ok: true, drafts });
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
