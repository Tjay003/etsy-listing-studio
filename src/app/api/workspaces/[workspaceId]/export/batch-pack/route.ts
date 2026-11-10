import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { createBatchListingPacksZip } from "@/services/listing-pack-export-service";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => ({}));

    // Query products
    let query = authCtx.client
      .from("source_products")
      .select(`
        *,
        shop_profile:shop_profiles!source_products_shop_profile_id_fkey(*)
      `)
      .eq("workspace_id", params.workspaceId)
      .is("trashed_at", null)
      .order("item_number", { ascending: true });

    if (body.shopProfileId) {
      query = query.eq("shop_profile_id", body.shopProfileId);
    }

    if (body.productIds && body.productIds.length > 0) {
      query = query.in("id", body.productIds);
    }

    const { data: products, error } = await query;
    if (error || !products || products.length === 0) {
      return NextResponse.json(
        { error: "No matching products found to export" },
        { status: 404 }
      );
    }

    // Build items bundle
    const items = [];
    for (const prod of products) {
      // Latest draft
      const { data: drafts } = await authCtx.client
        .from("listing_drafts")
        .select("*")
        .eq("workspace_id", params.workspaceId)
        .eq("product_id", prod.id)
        .order("version", { ascending: false });

      const latestApproved = drafts?.find((d) => d.review_status === "approved");
      const selectedDraft = latestApproved || (drafts && drafts[0]) || null;

      // Scenes
      const { data: scenes } = await authCtx.client
        .from("scene_variants")
        .select("*")
        .eq("workspace_id", params.workspaceId)
        .eq("product_id", prod.id);

      items.push({
        product: prod,
        shopProfile: prod.shop_profile,
        draft: selectedDraft,
        sceneVariants: scenes || [],
      });
    }

    const batch = await createBatchListingPacksZip({ items });

    return new Response(batch.zipBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${batch.filename}"`,
        "Content-Length": String(batch.zipBuffer.length),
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
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
