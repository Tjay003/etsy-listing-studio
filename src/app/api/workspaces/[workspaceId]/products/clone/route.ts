import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiAuthContext } from "@/lib/api-auth";
import { toHttpError } from "@/lib/http-errors";
import { ValidationError } from "@/services/errors";
import { cloneProductsToShop } from "@/services/cross-shop-clone-service";

const CloneProductsSchema = z.object({
  sourceProductIds: z.array(z.string().uuid()).min(1).max(200),
  targetShopProfileId: z.string().uuid(),
});

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => null);
    const parsed = CloneProductsSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid clone request");
    }

    const result = await cloneProductsToShop(authCtx.client, {
      workspaceId: params.workspaceId,
      sourceProductIds: parsed.data.sourceProductIds,
      targetShopProfileId: parsed.data.targetShopProfileId,
    });

    return NextResponse.json(result);
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
