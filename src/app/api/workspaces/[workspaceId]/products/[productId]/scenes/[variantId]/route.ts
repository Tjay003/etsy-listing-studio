import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { z } from "zod";
import {
  setVariantApproval,
  setVariantAltText,
  deleteSceneVariant,
  type SceneVariantRecord,
} from "@/services/scene-generation-service";
import { ALT_TEXT_MAX } from "@/lib/domain/alt-text";
import { toHttpError } from "@/lib/http-errors";

// The 250 limit applies to the trimmed text the service stores.
const PatchSchema = z.object({
  approved: z.boolean().optional(),
  alt_text: z
    .string()
    .refine((s) => s.trim().length <= ALT_TEXT_MAX)
    .nullable()
    .optional(),
});

export async function PATCH(
  request: Request,
  props: {
    params: Promise<{ workspaceId: string; productId: string; variantId: string }>;
  }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const parsed = PatchSchema.safeParse(await request.json().catch(() => null));

    if (
      !parsed.success ||
      (parsed.data.approved === undefined && parsed.data.alt_text === undefined)
    ) {
      return NextResponse.json(
        {
          error: `Send approved (boolean) and/or alt_text (string up to ${ALT_TEXT_MAX} characters, or null)`,
        },
        { status: 400 }
      );
    }

    const ids = {
      workspaceId: params.workspaceId,
      productId: params.productId,
      variantId: params.variantId,
    };
    let updated: SceneVariantRecord | null = null;

    if (parsed.data.approved !== undefined) {
      updated = await setVariantApproval(authCtx.client, {
        ...ids,
        approved: parsed.data.approved,
      });
    }
    if (parsed.data.alt_text !== undefined) {
      updated = await setVariantAltText(authCtx.client, {
        ...ids,
        altText: parsed.data.alt_text,
      });
    }

    return NextResponse.json({ ok: true, variant: updated });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

export async function DELETE(
  request: Request,
  props: {
    params: Promise<{ workspaceId: string; productId: string; variantId: string }>;
  }
) {
  const params = await props.params;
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
