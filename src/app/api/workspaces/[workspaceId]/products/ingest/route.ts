import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getApiAuthContext } from "@/lib/api-auth";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json();

    const shopProfileId = body.shopProfileId || authCtx.activeShopId;
    if (!shopProfileId) {
      return NextResponse.json(
        { error: "shopProfileId is required" },
        { status: 400 }
      );
    }

    const result = await ingestAliExpressProduct(authCtx.client, {
      workspaceId: params.workspaceId,
      shopProfileId,
      sourceUrl: body.sourceUrl,
      sourceProductId: body.sourceProductId,
      title: body.title,
      supplierPrice: body.supplierPrice,
      quotationPrice: body.quotationPrice,
      specs: body.specs,
      descriptionText: body.descriptionText,
      mainImages: Array.isArray(body.mainImages) ? body.mainImages : [],
      variationImages: Array.isArray(body.variationImages)
        ? body.variationImages
        : [],
      descriptionImages: Array.isArray(body.descriptionImages)
        ? body.descriptionImages
        : [],
      notes: body.notes,
      overwriteIfExists: Boolean(body.overwriteIfExists),
    });

    revalidatePath("/catalog");
    revalidatePath("/studio");

    return NextResponse.json({
      ok: true,
      product: result.product,
      itemNumber: result.itemNumber,
      isDuplicate: result.isDuplicate,
      wasRestored: Boolean(result.wasRestored),
      imageCounts: result.imageCounts,
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
