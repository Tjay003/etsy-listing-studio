import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiAuthContext } from "@/lib/api-auth";
import { toHttpError } from "@/lib/http-errors";
import { LISTING_EXPORT_MAX_ROWS } from "@/lib/export/listing-export";
import { buildListingExportData } from "@/services/listing-pack-export-service";

const BodySchema = z.object({
  productIds: z.array(z.string().min(1)).min(1).max(LISTING_EXPORT_MAX_ROWS),
});

/**
 * POST: the JSON the browser needs to build a Listing Export (`listing.xlsx`
 * plus photos). Returns no image bytes; the browser fetches each photo from
 * `/api/storage/<key>`, so no response here comes near the 4.5 MB limit.
 */
export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: `productIds must list 1 to ${LISTING_EXPORT_MAX_ROWS} product ids` },
        { status: 400 }
      );
    }

    const rows = await buildListingExportData(authCtx.client, params.workspaceId, [
      ...new Set(parsed.data.productIds),
    ]);
    return NextResponse.json({ rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
