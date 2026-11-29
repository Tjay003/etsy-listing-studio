import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  getSourceProduct,
  updateProduct,
  softDeleteProduct,
  setReferenceImage,
} from "@/services/ingest-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const product = await getSourceProduct(
      authCtx.client,
      params.workspaceId,
      params.productId
    );
    return NextResponse.json({ ok: true, product });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json();

    if (body.trashed !== undefined) {
      await softDeleteProduct(
        authCtx.client,
        params.workspaceId,
        params.productId,
        Boolean(body.trashed)
      );
      return NextResponse.json({ ok: true });
    }

    if (body.reference_image_id !== undefined) {
      await setReferenceImage(
        authCtx.client,
        params.workspaceId,
        params.productId,
        body.reference_image_id
      );
    }

    const updated = await updateProduct(
      authCtx.client,
      params.workspaceId,
      params.productId,
      body
    );

    return NextResponse.json({ ok: true, product: updated });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
