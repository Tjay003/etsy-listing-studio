import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { approveDraft } from "@/services/copywriting-service";
import {
  markSheetRowStale,
  readSheetSyncState,
  shouldResyncSheetRow,
} from "@/services/google-sheets-sync-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(
  request: Request,
  props: {
    params: Promise<{ workspaceId: string; productId: string; draftId: string }>;
  }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    let reviewNote = "Approved";
    try {
      const body = await request.json();
      if (body?.reviewNote) reviewNote = body.reviewNote;
    } catch {
      // Body is optional
    }

    // Read before approving: was this product's row already in the sheet?
    const before = await readSheetSyncState(authCtx.client, params.workspaceId, params.productId);

    const draft = await approveDraft(
      authCtx.client,
      params.workspaceId,
      params.draftId,
      reviewNote
    );

    // Only approval re-syncs a row. Draft edits never do: an edit sends the
    // draft back to review, so unreviewed text cannot reach the sheet until
    // the Operator approves it here.
    const sheetResync =
      draft.product_id === params.productId &&
      shouldResyncSheetRow({
        wasSynced: Boolean(before.lastSyncedAt),
        hasApprovedDraft: draft.review_status === "approved",
        change: "reapproved",
      });
    if (sheetResync) {
      await markSheetRowStale(authCtx.client, params.workspaceId, params.productId);
    }

    return NextResponse.json({ ok: true, draft, sheetResync });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
