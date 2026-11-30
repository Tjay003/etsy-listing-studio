import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  createBatchListingPacksZip,
  fetchBatchProductExportBundles,
} from "@/services/listing-pack-export-service";
import { toHttpError } from "@/lib/http-errors";

// Provider calls / ZIP builds can take minutes; provider fetches time out
// at 240 s (src/lib/provider-timeout.ts) so the job fails before this limit.
export const runtime = "nodejs";
export const maxDuration = 300;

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

    // Build items bundle using consolidated query helper
    const productIds = products.map((p) => p.id);
    const bundlesMap = await fetchBatchProductExportBundles(
      authCtx.client,
      params.workspaceId,
      productIds
    );

    const items = products.map((prod) => {
      const bundle = bundlesMap.get(prod.id) || { draft: null, sceneVariants: [] };
      return {
        product: prod,
        shopProfile: prod.shop_profile,
        draft: bundle.draft,
        sceneVariants: bundle.sceneVariants,
        workspaceId: authCtx.workspaceId,
      };
    });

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
    return toHttpError(err);
  }
}
