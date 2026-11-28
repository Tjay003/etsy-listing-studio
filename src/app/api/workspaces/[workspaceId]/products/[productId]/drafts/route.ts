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

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json();

    const { data: existing } = await authCtx.client
      .from("listing_drafts")
      .select("version")
      .eq("workspace_id", params.workspaceId)
      .eq("product_id", params.productId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextVersion = (existing?.version ?? 0) + 1;

    const { data: draft, error } = await authCtx.client
      .from("listing_drafts")
      .insert({
        workspace_id: params.workspaceId,
        product_id: params.productId,
        version: nextVersion,
        review_status: "draft",
        review_note: "Manual edit",
        title: typeof body.title === "string" ? body.title : "",
        description:
          typeof body.description === "string" ? body.description : "",
        category: typeof body.category === "string" ? body.category : "",
        tags: Array.isArray(body.tags) ? body.tags : [],
        evidence: [],
        inspected_images: [],
        conflicts: [],
        omitted_fields: [],
        warnings: [],
        validation_issues: [],
      })
      .select("*")
      .single();

    if (error || !draft) {
      return NextResponse.json(
        { error: error?.message || "Failed to create draft" },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, draft }, { status: 201 });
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
