import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { addManualProductImage } from "@/services/ingest-service";
import { toHttpError } from "@/lib/http-errors";

/**
 * Adds one raw photo to an existing Source Product. Harvest sends each photo
 * after the first in its own request to stay under Vercel's 4.5 MB body cap.
 */
export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const formData = await request.formData();

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: "One photo file is required" },
        { status: 400 }
      );
    }

    const sortIndexRaw = formData.get("sortIndex");
    let sortIndex: number | undefined;
    if (typeof sortIndexRaw === "string" && sortIndexRaw !== "") {
      sortIndex = Number(sortIndexRaw);
      if (!Number.isInteger(sortIndex) || sortIndex < 0 || sortIndex > 1000) {
        return NextResponse.json(
          { error: "sortIndex must be a non-negative integer" },
          { status: 400 }
        );
      }
    }

    const image = await addManualProductImage(authCtx.client, {
      workspaceId: params.workspaceId,
      productId: params.productId,
      sortIndex,
      setAsReference: formData.get("setAsReference") === "true",
      file: {
        filename: file.name || "upload.jpg",
        buffer: Buffer.from(await file.arrayBuffer()),
        contentType: file.type || "image/jpeg",
      },
    });

    return NextResponse.json({ ok: true, image });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
