import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  getSourceProduct,
  updateProduct,
  softDeleteProduct,
  setReferenceImage,
} from "@/services/ingest-service";
import {
  markSheetRowStale,
  normalizeSheetPrice,
  readSheetSyncState,
  shouldResyncSheetRow,
} from "@/services/google-sheets-sync-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const product = await getSourceProduct(
      authCtx.client,
      params.workspaceId,
      params.productId
    );
    return NextResponse.json({ ok: true, product });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json();

    if (body.trashed !== undefined) {
      await softDeleteProduct(
        authCtx.client,
        params.workspaceId,
        params.productId,
        Boolean(body.trashed)
      );
      return NextResponse.json({ ok: true });
    }

    if (body.reference_image_id !== undefined) {
      await setReferenceImage(
        authCtx.client,
        params.workspaceId,
        params.productId,
        body.reference_image_id
      );
    }

    // A price change on a listing already in the sheet re-sends its row.
    const priceSent = body.quotation_price !== undefined;
    const before = priceSent
      ? await readSheetSyncState(authCtx.client, params.workspaceId, params.productId)
      : null;

    const updated = await updateProduct(
      authCtx.client,
      params.workspaceId,
      params.productId,
      body
    );

    let sheetResync = false;
    if (before && normalizeSheetPrice(updated.quotation_price) !== before.quotationPrice) {
      sheetResync = shouldResyncSheetRow({
        wasSynced: Boolean(before.lastSyncedAt),
        hasApprovedDraft: before.hasApprovedDraft,
        change: "price",
      });
      if (sheetResync) {
        await markSheetRowStale(authCtx.client, params.workspaceId, params.productId);
      }
    }

    return NextResponse.json({ ok: true, product: updated, sheetResync });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
