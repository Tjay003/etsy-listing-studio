import type { Json } from "@/lib/database.types";
import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { toHttpError } from "@/lib/http-errors";
import {
  DraftFieldsSchema,
  invalidDraftResponse,
  validateDraftFields,
} from "@/services/draft-edit-validation";

const DraftEditSchema = DraftFieldsSchema.refine((patch) => Object.keys(patch).length > 0, {
  message: "At least one field is required.",
});

export async function PATCH(
  request: Request,
  props: {
    params: Promise<{ workspaceId: string; productId: string; draftId: string }>;
  }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const parsed = DraftEditSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return invalidDraftResponse(parsed.error.issues);
    const patch = parsed.data;
    const db = authCtx.client;

    const { data: current } = await db
      .from("listing_drafts")
      .select("*")
      .eq("id", params.draftId)
      .eq("workspace_id", params.workspaceId)
      .eq("product_id", params.productId)
      .maybeSingle();
    if (!current) {
      return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    }

    const merged = {
      title: patch.title ?? current.title ?? "",
      description: patch.description ?? current.description ?? "",
      category: patch.category ?? current.category ?? "",
      tags: patch.tags ?? current.tags ?? [],
    };

    const validation = await validateDraftFields(db, params, merged);
    if (!validation.ok) return validation.response;
    const { issues } = validation;

    const changed = (Object.keys(patch) as Array<keyof typeof merged>).some(
      (field) =>
        JSON.stringify(merged[field]) !== JSON.stringify(current[field])
    );
    // Unreviewed text must not stay approved, or it could reach Sheets.
    const reapprovalRequired = changed && current.review_status === "approved";

    const { data: draft, error } = await db
      .from("listing_drafts")
      .update({
        ...patch,
        validation_issues: issues as unknown as NonNullable<Json>,
        ...(reapprovalRequired ? { review_status: "needs_review" } : {}),
      })
      .eq("id", params.draftId)
      .eq("workspace_id", params.workspaceId)
      .eq("product_id", params.productId)
      .select("*")
      .single();

    if (error || !draft) {
      return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, draft, reapprovalRequired });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
