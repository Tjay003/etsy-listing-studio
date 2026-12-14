import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  syncProductToGoogleSheets,
  syncBatchToGoogleSheets,
} from "@/services/google-sheets-sync-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => ({}));

    if (body.productId) {
      const res = await syncProductToGoogleSheets(
        authCtx.client,
        params.workspaceId,
        body.productId
      );
      return NextResponse.json({
        ok: true,
        success: true,
        count: 1,
        sheetName: res.sheetName,
        payload: res.payload,
        webhookResponse: res.webhookResponse,
      });
    }

    // Batch sync
    const res = await syncBatchToGoogleSheets(
      authCtx.client,
      params.workspaceId,
      {
        shopProfileId: body.shopProfileId,
        productIds: body.productIds,
      }
    );

    return NextResponse.json({
      ok: true,
      success: true,
      count: res.count,
      syncedIds: res.syncedIds,
      skipped: res.skipped,
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
