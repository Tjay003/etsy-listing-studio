import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { testWebhookConnection } from "@/services/google-sheets-sync-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => ({}));

    if (!body.webhookUrl) {
      return NextResponse.json(
        { ok: false, error: "webhookUrl is required" },
        { status: 400 }
      );
    }

    const testRes = await testWebhookConnection(body.webhookUrl);
    return NextResponse.json({
      ok: testRes.success,
      ...testRes,
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
