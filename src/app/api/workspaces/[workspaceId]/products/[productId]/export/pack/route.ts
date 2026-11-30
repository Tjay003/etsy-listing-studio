import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  createListingPackZip,
  fetchProductExportBundle,
} from "@/services/listing-pack-export-service";
import { toHttpError } from "@/lib/http-errors";

// Provider calls / ZIP builds can take minutes; provider fetches time out
// at 240 s (src/lib/provider-timeout.ts) so the job fails before this limit.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);

    // 1. Fetch product with shop profile
    const { data: product, error: prodErr } = await authCtx.client
      .from("source_products")
      .select(`
        *,
        shop_profile:shop_profiles!source_products_shop_profile_id_fkey(*)
      `)
      .eq("workspace_id", params.workspaceId)
      .eq("id", params.productId)
      .maybeSingle();

    if (prodErr || !product) {
      return NextResponse.json(
        { error: "Product not found or access denied" },
        { status: 404 }
      );
    }

    // 2. Fetch draft & scene variants bundle
    const { draft, sceneVariants } = await fetchProductExportBundle(
      authCtx.client,
      params.workspaceId,
      params.productId
    );

    // 3. Create ZIP
    const pack = await createListingPackZip({
      product,
      shopProfile: product.shop_profile,
      draft,
      sceneVariants,
      workspaceId: authCtx.workspaceId,
    });

    return new Response(pack.zipBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${pack.filename}"`,
        "Content-Length": String(pack.zipBuffer.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
