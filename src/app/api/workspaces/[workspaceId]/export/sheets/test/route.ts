import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { testWebhookConnection } from "@/services/google-sheets-sync-service";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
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
    const msg = err instanceof Error ? err.message : "Internal server error";
    const status =
      msg.includes("Authentication") || msg.includes("token")
        ? 401
        : msg.includes("Unauthorized")
        ? 403
        : 400;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}
