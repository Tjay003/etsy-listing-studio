import { getApiAuthContext } from "@/lib/api-auth";
import { buildCleanScenesZip } from "@/services/scene-prompt-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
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
    return toHttpError(err);
  }
}
