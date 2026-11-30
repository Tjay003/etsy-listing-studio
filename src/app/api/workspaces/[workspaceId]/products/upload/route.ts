import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { ingestManualProduct } from "@/services/ingest-service";
import { toHttpError } from "@/lib/http-errors";
import { readUploadedImage } from "@/lib/uploaded-image";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const formData = await request.formData();

    const shopProfileId =
      (formData.get("shopProfileId") as string) || authCtx.activeShopId;
    if (!shopProfileId) {
      return NextResponse.json(
        { error: "shopProfileId is required" },
        { status: 400 }
      );
    }

    const title = (formData.get("title") as string) || "Manual Product";
    const notes = (formData.get("notes") as string) || "";
    const refIndexParsed = parseInt(
      (formData.get("referenceIndex") as string) || "0",
      10
    );
    const referenceIndex = Number.isNaN(refIndexParsed) ? 0 : refIndexParsed;

    const files: Array<{
      filename: string;
      buffer: Buffer;
      contentType?: string;
    }> = [];

    // Extract all file entries from formData
    const fileEntries = formData.getAll("files");
    for (const entry of fileEntries) {
      if (entry && typeof entry === "object" && "arrayBuffer" in entry) {
        const file = entry as File;
        // Size cap and type from the file's bytes, never the client's `file.type`.
        files.push({ filename: file.name || "upload.jpg", ...(await readUploadedImage(file)) });
      }
    }

    if (files.length === 0) {
      return NextResponse.json(
        { error: "At least one photo file is required" },
        { status: 400 }
      );
    }

    const result = await ingestManualProduct(authCtx.client, {
      workspaceId: params.workspaceId,
      shopProfileId,
      title,
      notes,
      referenceIndex,
      files,
    });

    return NextResponse.json({
      ok: true,
      product: result.product,
      itemNumber: result.itemNumber,
      imageCounts: result.imageCounts,
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
