import { NextResponse } from "next/server";
import { z } from "zod";
import type { Db } from "./errors";
import { validateCopywritingDraft, type ListingValidationIssueV1 } from "@/lib/domain/contracts";

/**
 * Validate-before-write for manual listing draft edits (POST and PATCH).
 * Same Etsy limits and shop banned phrases the AI-generated drafts are held
 * to (validateCopywritingDraft): blocking issues refuse the write with 422,
 * warnings are stored in `validation_issues`.
 */

export const DraftFieldsSchema = z
  .object({
    title: z.string().max(140),
    description: z.string(),
    category: z.string(),
    tags: z.array(z.string().trim().min(1).max(20)).max(13),
  })
  .partial();

export type DraftFields = {
  title: string;
  description: string;
  category: string;
  tags: string[];
};

export type DraftFieldsPatch = z.infer<typeof DraftFieldsSchema>;

export function invalidDraftResponse(issues: z.ZodIssue[]): NextResponse {
  return NextResponse.json({ error: "Invalid draft edit", issues }, { status: 422 });
}

async function loadBannedLanguage(
  db: Db,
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

/**
 * Returns either the issues to store with the draft, or a 422 response
 * listing the blocking ones.
 */
export async function validateDraftFields(
  db: Db,
  params: { workspaceId: string; productId: string },
  fields: DraftFields
): Promise<
  | { ok: true; issues: ListingValidationIssueV1[] }
  | { ok: false; response: NextResponse }
> {
  const issues = validateCopywritingDraft(
    { listing: { ...fields, price: null } },
    { bannedLanguage: await loadBannedLanguage(db, params) }
  );
  const blocking = issues.filter((i) => i.severity === "blocking");
  if (blocking.length > 0) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: blocking.map((i) => i.message).join(" "), issues: blocking },
        { status: 422 }
      ),
    };
  }
  return { ok: true, issues };
}
