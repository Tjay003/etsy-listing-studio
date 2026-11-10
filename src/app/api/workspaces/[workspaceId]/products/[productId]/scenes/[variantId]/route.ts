import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  setVariantApproval,
  deleteSceneVariant,
} from "@/services/scene-generation-service";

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
