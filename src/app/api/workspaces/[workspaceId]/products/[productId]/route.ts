import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiAuthContext } from "@/lib/api-auth";
import { parseQuotationPrice } from "@/lib/domain/pricing";
import {
  getSourceProduct,
  updateProduct,
  softDeleteProduct,
  setReferenceImage,
} from "@/services/ingest-service";
import {
  markSheetRowStale,
  normalizeSheetPrice,
  readSheetSyncState,
  shouldResyncSheetRow,
} from "@/services/google-sheets-sync-service";
import { toHttpError } from "@/lib/http-errors";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { ConflictError } from "@/services/errors";
import { getStorageService } from "@/services/storage-service";
import { purgeProductForever } from "@/services/trash-purge-service";

export async function GET(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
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

const PRODUCT_STATUS_VALUES = [
  "draft",
  "approved",
  "published",
  "archived",
  "rejected",
] as const;

const PatchProductSchema = z.object({
  trashed: z.boolean().optional(),
  reference_image_id: z.string().optional(),
  title: z.string().optional(),
  quotation_price: z.string().nullable().optional(),
  custom_listing_price: z
    .union([z.string(), z.null()])
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === null) return val;
      const trimmed = val.trim();
      if (trimmed === "") return null;
      if (trimmed.length > 64 || parseQuotationPrice(trimmed) === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "custom_listing_price must be a positive numeric price (max 64 characters) or null",
        });
        return z.NEVER;
      }
      return trimmed;
    }),
  supplier_price: z.string().nullable().optional(),
  status: z.enum(PRODUCT_STATUS_VALUES).optional(),
  notes: z.string().optional(),
  sizing_image_ids: z.array(z.string()).optional(),
  edited_photos_ready: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const rawBody = await request.json().catch(() => null);
    const parsed = PatchProductSchema.safeParse(rawBody);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return NextResponse.json(
        {
          error:
            parsed.success
              ? "No valid fields to update"
              : parsed.error.issues[0]?.message ?? "Invalid product update payload",
        },
        { status: 400 }
      );
    }

    const body = parsed.data;

    if (body.trashed !== undefined) {
      await softDeleteProduct(
        authCtx.client,
        params.workspaceId,
        params.productId,
        body.trashed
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

    // A price change on a listing already in the sheet re-sends its row.
    const priceSent =
      body.quotation_price !== undefined || body.custom_listing_price !== undefined;
    const before = priceSent
      ? await readSheetSyncState(authCtx.client, params.workspaceId, params.productId)
      : null;

    const updated = await updateProduct(
      authCtx.client,
      params.workspaceId,
      params.productId,
      body
    );

    let sheetResync = false;
    const priceChanged =
      before != null &&
      (normalizeSheetPrice(updated.quotation_price) !== before.quotationPrice ||
        normalizeSheetPrice(updated.custom_listing_price) !== before.customListingPrice);
    if (priceChanged) {
      sheetResync = shouldResyncSheetRow({
        wasSynced: Boolean(before.lastSyncedAt),
        hasApprovedDraft: before.hasApprovedDraft,
        change: "price",
      });
      if (sheetResync) {
        await markSheetRowStale(authCtx.client, params.workspaceId, params.productId);
      }
    }

    return NextResponse.json({ ok: true, product: updated, sheetResync });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

/** Delete forever: permanently removes a product that is already in Trash, with its stored images. */
export async function DELETE(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    // Read as the Operator (RLS), so the service_role client below only ever
    // sees a product this caller owns.
    const product = await getSourceProduct(
      authCtx.client,
      authCtx.workspaceId,
      params.productId
    );
    if (!product.trashed_at) {
      throw new ConflictError("Move the product to Trash before deleting it forever");
    }

    const result = await purgeProductForever(createServiceRoleClient(), getStorageService(), {
      workspaceId: authCtx.workspaceId,
      productId: product.id,
      cutoffIso: null,
      reason: "delete-forever",
    });
    if (result.outcome === "restored") {
      throw new ConflictError("This product is no longer in Trash");
    }
    if (result.outcome === "dry-run") {
      throw new ConflictError("Permanent delete is switched off right now. Nothing was deleted.");
    }
    if (result.outcome === "failed") {
      return NextResponse.json(
        { error: "Some photos could not be deleted. The product is still in Trash, so please try again." },
        { status: 502 }
      );
    }
    return NextResponse.json({
      ok: true,
      objectsDeleted: result.objectsDeleted,
      bytesDeleted: result.bytesDeleted,
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
