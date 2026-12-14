import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import type { ScenePromptPackPayload } from "@/lib/domain/contracts";
import { sortImagesForEvidenceSheet } from "@/services/evidence-sheet";
import {
  buildBatchFlowAgentZip,
  extractSlotTemplates,
  type BatchFlowAgentZipEntry,
  type PromptPackImageSource,
} from "@/services/scene-prompt-service";
import { toHttpError } from "@/lib/http-errors";

// Provider calls / ZIP builds can take minutes; provider fetches time out
// at 240 s (src/lib/provider-timeout.ts) so the job fails before this limit.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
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
        .select("id, item_number, title, reference_image_id, shop_profile_id")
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
        latestPackByProduct.set(pid, row as unknown as ScenePromptPackPayload);
      }
    }

    const shopIds = Array.from(
      new Set(
        (prodRes.data || [])
          .map((p) => p.shop_profile_id as string | null)
          .filter((id): id is string => Boolean(id))
      )
    );
    const templatesByShopId = new Map<string, ReturnType<typeof extractSlotTemplates>>();
    if (shopIds.length > 0) {
      const { data: shops } = await authCtx.client
        .from("shop_profiles")
        .select("id, scene_slots")
        .eq("workspace_id", params.workspaceId)
        .in("id", shopIds);
      for (const s of shops || []) {
        templatesByShopId.set(
          s.id as string,
          extractSlotTemplates(
            (s.scene_slots as Array<Record<string, unknown>> | null) ?? null
          )
        );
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
        workspaceId: authCtx.workspaceId,
        slotTemplates: p.shop_profile_id
          ? templatesByShopId.get(p.shop_profile_id as string) ?? []
          : [],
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
    return toHttpError(err);
  }
}
