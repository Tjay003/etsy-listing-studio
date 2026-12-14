import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { auditAndPolishListingDraft } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string; draftId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const result = await auditAndPolishListingDraft(
      authCtx.client,
      params.workspaceId,
      params.productId,
      params.draftId
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
