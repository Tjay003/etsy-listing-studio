import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { buildCleanScenesZip } from "@/services/scene-prompt-service";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const result = await buildCleanScenesZip(
      authCtx.client,
      params.workspaceId,
      params.productId
    );

    return new Response(new Uint8Array(result.zipBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Content-Length": String(result.zipBuffer.length),
        "Cache-Control": "no-store",
      },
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
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
