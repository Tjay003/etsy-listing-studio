import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getApiAuthContext } from "@/lib/api-auth";
import { validateCopywritingDraft } from "@/lib/domain/contracts";
import { toHttpError } from "@/lib/http-errors";

// Same Etsy limits the AI-generated drafts are held to (validateCopywritingDraft).
const DraftEditSchema = z
  .object({
    title: z.string().max(140),
    description: z.string(),
    category: z.string(),
    tags: z.array(z.string().trim().min(1).max(20)).max(13),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "At least one field is required.",
  });

async function loadBannedLanguage(
  db: SupabaseClient,
  params: { workspaceId: string; productId: string }
): Promise<string | undefined> {
  const { data: product } = await db
    .from("source_products")
    .select("shop_profile_id")
    .eq("id", params.productId)
    .eq("workspace_id", params.workspaceId)
    .maybeSingle();
  if (!product?.shop_profile_id) return undefined;
  const { data: shop } = await db
    .from("shop_profiles")
    .select("banned_language")
    .eq("id", product.shop_profile_id)
    .maybeSingle();
  return shop?.banned_language ?? undefined;
}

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
    const parsed = DraftEditSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid draft edit", issues: parsed.error.issues },
        { status: 422 }
      );
    }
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

    const issues = validateCopywritingDraft(
      { listing: { ...merged, price: null } },
      { bannedLanguage: await loadBannedLanguage(db, params) }
    );
    const blocking = issues.filter((i) => i.severity === "blocking");
    if (blocking.length > 0) {
      return NextResponse.json(
        { error: blocking.map((i) => i.message).join(" "), issues: blocking },
        { status: 422 }
      );
    }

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
        validation_issues: issues,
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
