import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import type { PromptPackExportMode } from "@/lib/scene-flow-agent";
import { sortImagesForEvidenceSheet } from "@/services/evidence-sheet";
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
    const mode: PromptPackExportMode =
      modeParam === "flow-agent"
        ? "flow-agent"
        : modeParam === "separate"
        ? "separate"
        : "flow";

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

    const [imgRes, prodRes] = await Promise.all([
      authCtx.client
        .from("product_images")
        .select("id, role, sort_index, storage_kind, remote_url, r2_key")
        .eq("workspace_id", params.workspaceId)
        .eq("product_id", params.productId)
        .order("sort_index", { ascending: true }),
      authCtx.client
        .from("source_products")
        .select("title, reference_image_id")
        .eq("workspace_id", params.workspaceId)
        .eq("id", params.productId)
        .maybeSingle(),
    ]);

    if (imgRes.error) {
      throw new Error(imgRes.error.message);
    }

    const imagesById = new Map<string, PromptPackImageSource>();
    for (const row of imgRes.data || []) {
      imagesById.set(row.id, row as PromptPackImageSource);
    }

    const fallbackRefId = prodRes.data?.reference_image_id ?? null;
    const orderedImageIds = sortImagesForEvidenceSheet(
      (imgRes.data || []) as Array<{
        id: string;
        role?: string | null;
        sort_index?: number | null;
      }>,
      fallbackRefId
    ).map((img) => img.id);

    const result = await buildPromptPackZip(pack, imagesById, mode, undefined, {
      productTitle: prodRes.data?.title ?? null,
      fallbackReferenceImageId: fallbackRefId,
      orderedImageIds,
    });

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
