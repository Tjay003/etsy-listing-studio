import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  setVariantApproval,
  deleteSceneVariant,
} from "@/services/scene-generation-service";
import { toHttpError } from "@/lib/http-errors";

export async function PATCH(
  request: Request,
  {
    params,
  }: {
    params: { workspaceId: string; productId: string; variantId: string };
  }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json();

    if (body.approved === undefined) {
      return NextResponse.json(
        { error: "approved boolean is required" },
        { status: 400 }
      );
    }

    const updated = await setVariantApproval(authCtx.client, {
      workspaceId: params.workspaceId,
      productId: params.productId,
      variantId: params.variantId,
      approved: Boolean(body.approved),
    });

    return NextResponse.json({ ok: true, variant: updated });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

export async function DELETE(
  request: Request,
  {
    params,
  }: {
    params: { workspaceId: string; productId: string; variantId: string };
  }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);

    await deleteSceneVariant(
      authCtx.client,
      params.workspaceId,
      params.productId,
      params.variantId
    );

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
