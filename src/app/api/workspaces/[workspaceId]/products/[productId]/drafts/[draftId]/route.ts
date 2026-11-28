import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";

export async function PATCH(
  request: Request,
  {
    params,
  }: {
    params: { workspaceId: string; productId: string; draftId: string };
  }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json();

    const updatePayload: Record<string, unknown> = {};
    if (typeof body.title === "string") updatePayload.title = body.title;
    if (typeof body.description === "string")
      updatePayload.description = body.description;
    if (typeof body.category === "string")
      updatePayload.category = body.category;
    if (Array.isArray(body.tags)) updatePayload.tags = body.tags;

    const { data: draft, error } = await authCtx.client
      .from("listing_drafts")
      .update(updatePayload)
      .eq("id", params.draftId)
      .eq("workspace_id", params.workspaceId)
      .eq("product_id", params.productId)
      .select("*")
      .single();

    if (error || !draft) {
      return NextResponse.json(
        { error: error?.message || "Draft not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, draft });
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
