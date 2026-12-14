import type { Json } from "@/lib/database.types";
import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getListingDrafts } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";
import {
  DraftFieldsSchema,
  invalidDraftResponse,
  validateDraftFields,
} from "@/services/draft-edit-validation";

export async function GET(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const drafts = await getListingDrafts(
      authCtx.client,
      params.workspaceId,
      params.productId
    );
    return NextResponse.json({ ok: true, drafts });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const parsed = DraftFieldsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return invalidDraftResponse(parsed.error.issues);
    const fields = {
      title: parsed.data.title ?? "",
      description: parsed.data.description ?? "",
      category: parsed.data.category ?? "",
      tags: parsed.data.tags ?? [],
    };
    const validation = await validateDraftFields(authCtx.client, params, fields);
    if (!validation.ok) return validation.response;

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
        ...fields,
        evidence: [],
        inspected_images: [],
        conflicts: [],
        omitted_fields: [],
        warnings: [],
        validation_issues: validation.issues as unknown as NonNullable<Json>,
      })
      .select("*")
      .single();

    if (error || !draft) {
      throw new Error(`Failed to create draft: ${error?.message ?? "no row"}`);
    }

    return NextResponse.json({ ok: true, draft }, { status: 201 });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
