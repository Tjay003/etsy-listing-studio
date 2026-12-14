import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  uploadScrubbedScenesBatch,
  type BatchSceneUploadFile,
} from "@/services/scene-prompt-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const formData = await request.formData();

    const files: BatchSceneUploadFile[] = [];
    for (const value of formData.values()) {
      if (value instanceof File && value.size > 0) {
        const arrayBuffer = await value.arrayBuffer();
        files.push({
          buffer: Buffer.from(arrayBuffer),
          filename: value.name,
        });
      }
    }

    if (files.length === 0) {
      return NextResponse.json(
        { error: "At least one image file is required" },
        { status: 400 }
      );
    }

    const variants = await uploadScrubbedScenesBatch(
      authCtx.client,
      params.workspaceId,
      params.productId,
      files
    );

    return NextResponse.json({ ok: true, variants });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
