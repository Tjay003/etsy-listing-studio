import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import type { ScenePromptPackPayload } from "@/lib/domain/contracts";
import { sortImagesForEvidenceSheet } from "@/services/evidence-sheet";
import {
  buildBatchFlowAgentZip,
  type BatchFlowAgentZipEntry,
  type PromptPackImageSource,
} from "@/services/scene-prompt-service";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => ({}));
    const rawIds: unknown[] = Array.isArray(body?.productIds)
      ? body.productIds
      : [];
    const productIds = Array.from(
      new Set(
        rawIds.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0
        )
      )
    ).slice(0, 30);

    if (productIds.length === 0) {
      return NextResponse.json(
        { error: "Select at least 1 product to export a Flow ZIP." },
        { status: 400 }
      );
    }

    const [prodRes, imgRes, packRes] = await Promise.all([
      authCtx.client
        .from("source_products")
        .select("id, item_number, title, reference_image_id")
        .eq("workspace_id", params.workspaceId)
        .in("id", productIds)
        .order("item_number", { ascending: true }),
      authCtx.client
        .from("product_images")
        .select("id, product_id, role, sort_index, storage_kind, remote_url, r2_key")
        .eq("workspace_id", params.workspaceId)
        .in("product_id", productIds)
        .order("sort_index", { ascending: true }),
      authCtx.client
        .from("scene_prompt_packs")
        .select("*")
        .eq("workspace_id", params.workspaceId)
        .in("product_id", productIds)
        .order("created_at", { ascending: false }),
    ]);

    if (prodRes.error) throw new Error(prodRes.error.message);
    if (imgRes.error) throw new Error(imgRes.error.message);
    if (packRes.error) throw new Error(packRes.error.message);

    const rawImagesByProduct = new Map<
      string,
      Array<{ id: string; role?: string | null; sort_index?: number | null }>
    >();
    const imagesByProduct = new Map<string, Map<string, PromptPackImageSource>>();
    for (const row of imgRes.data || []) {
      const pid = row.product_id as string;
      if (!imagesByProduct.has(pid)) {
        imagesByProduct.set(pid, new Map());
        rawImagesByProduct.set(pid, []);
      }
      imagesByProduct.get(pid)!.set(row.id as string, row as PromptPackImageSource);
      rawImagesByProduct.get(pid)!.push({
        id: row.id as string,
        role: row.role as string | null,
        sort_index: row.sort_index as number | null,
      });
    }

    const latestPackByProduct = new Map<string, ScenePromptPackPayload>();
    for (const row of packRes.data || []) {
      const pid = row.product_id as string;
      if (!latestPackByProduct.has(pid)) {
        latestPackByProduct.set(pid, row as ScenePromptPackPayload);
      }
    }

    const entries: BatchFlowAgentZipEntry[] = (prodRes.data || []).map((p) => {
      const pid = p.id as string;
      const refId = (p.reference_image_id as string | null) ?? null;
      const orderedImageIds = sortImagesForEvidenceSheet(
        rawImagesByProduct.get(pid) ?? [],
        refId
      ).map((img) => img.id);

      return {
        productId: pid,
        itemNumber: formatItemNumber(p.item_number as number),
        title: (p.title as string) || "Untitled Product",
        fallbackReferenceImageId: refId,
        orderedImageIds,
        pack: latestPackByProduct.get(pid) ?? null,
        imagesById: imagesByProduct.get(pid) ?? new Map(),
      };
    });

    const result = await buildBatchFlowAgentZip(entries);
    if (result.includedCount === 0) {
      return NextResponse.json(
        {
          error:
            "None of the selected products have I2I prompt packs yet. Run Copy + I2I ($0) first.",
        },
        { status: 404 }
      );
    }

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
