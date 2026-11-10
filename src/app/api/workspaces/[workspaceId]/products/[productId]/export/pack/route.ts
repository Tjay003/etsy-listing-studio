import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  createListingPackZip,
  fetchProductExportBundle,
} from "@/services/listing-pack-export-service";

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
