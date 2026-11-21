import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  buildPromptPackZip,
  getLatestScenePromptPack,
  type PromptPackImageSource,
} from "@/services/scene-prompt-service";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const url = new URL(request.url);
    const modeParam = url.searchParams.get("mode");
    const mode: "flow" | "separate" =
      modeParam === "separate" ? "separate" : "flow";

    const pack = await getLatestScenePromptPack(
      authCtx.client,
      params.workspaceId,
      params.productId
    );
    if (!pack) {
      return NextResponse.json(
        { error: "No scene prompt pack found for this product" },
        { status: 404 }
      );
    }

    const { data: imgRows, error: imgErr } = await authCtx.client
      .from("product_images")
      .select("id, storage_kind, remote_url, r2_key")
      .eq("workspace_id", params.workspaceId)
      .eq("product_id", params.productId);

    if (imgErr) {
      throw new Error(imgErr.message);
    }

    const imagesById = new Map<string, PromptPackImageSource>();
    for (const row of imgRows || []) {
      imagesById.set(row.id, row as PromptPackImageSource);
    }

    const result = await buildPromptPackZip(pack, imagesById, mode);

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
