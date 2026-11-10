import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { ingestManualProduct } from "@/services/ingest-service";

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
        const arrayBuffer = await file.arrayBuffer();
        files.push({
          filename: file.name || "upload.jpg",
          buffer: Buffer.from(arrayBuffer),
          contentType: file.type || "image/jpeg",
        });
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
    const msg = err instanceof Error ? err.message : "Internal server error";
    const status =
      msg.includes("Authentication") || msg.includes("token")
        ? 401
        : msg.includes("Unauthorized")
        ? 403
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
