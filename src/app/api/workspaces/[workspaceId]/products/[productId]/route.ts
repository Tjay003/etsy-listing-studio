import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  updateProduct,
  softDeleteProduct,
  setReferenceImage,
} from "@/services/ingest-service";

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
