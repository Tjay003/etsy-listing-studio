import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  syncProductToGoogleSheets,
  syncBatchToGoogleSheets,
} from "@/services/google-sheets-sync-service";
import { toHttpError } from "@/lib/http-errors";

// Photos are sent in chunks, each waiting for the Apps Script to save them in Drive.
export const maxDuration = 300;
export const runtime = "nodejs";

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => ({}));
    const origin = new URL(request.url).origin;

    if (body.productId) {
      const res = await syncProductToGoogleSheets(
        authCtx.client,
        params.workspaceId,
        body.productId,
        { origin }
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
        origin,
      }
    );

    return NextResponse.json(
      {
        ok: res.success,
        success: res.success,
        count: res.count,
        syncedIds: res.syncedIds,
        skipped: res.skipped,
        ...(res.error ? { error: res.error } : {}),
      },
      { status: res.success ? 200 : 502 }
    );
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
