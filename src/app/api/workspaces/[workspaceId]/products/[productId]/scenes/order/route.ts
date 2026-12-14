import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiAuthContext } from "@/lib/api-auth";
import { setGalleryOrder } from "@/services/scene-generation-service";
import { ValidationError } from "@/services/errors";
import { toHttpError } from "@/lib/http-errors";

const BodySchema = z.object({
  orderedIds: z.array(z.string().min(1)).max(500),
});

/**
 * PUT: rewrite the product's Gallery Order. The body lists every approved
 * Scene Variant id exactly once, Main Photo first.
 */
export async function PUT(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "orderedIds must be an array of scene ids" },
        { status: 400 }
      );
    }

    const variants = await setGalleryOrder(authCtx.client, {
      workspaceId: params.workspaceId,
      productId: params.productId,
      orderedIds: parsed.data.orderedIds,
    });

    return NextResponse.json({ ok: true, variants });
  } catch (err: unknown) {
    // A list that is not exactly the approved set is a bad request here.
    if (err instanceof ValidationError || (err instanceof Error && err.name === "ValidationError")) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return toHttpError(err);
  }
}
