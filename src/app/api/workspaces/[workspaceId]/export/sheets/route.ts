import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  syncProductToGoogleSheets,
  syncBatchToGoogleSheets,
} from "@/services/google-sheets-sync-service";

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
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    const status =
      msg.includes("Authentication") || msg.includes("token")
        ? 401
        : msg.includes("Unauthorized")
        ? 403
        : msg.includes("not found")
        ? 404
        : 400;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}
