import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  uploadScrubbedScenesBatch,
  type BatchSceneUploadFile,
} from "@/services/scene-prompt-service";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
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
