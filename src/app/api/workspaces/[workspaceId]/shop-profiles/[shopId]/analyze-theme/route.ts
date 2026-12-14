import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getShopProfile } from "@/services/shop-profile-service";
import { analyzeInspoTheme, type InspoImage } from "@/services/theme-analysis-service";
import { toHttpError } from "@/lib/http-errors";
import {
  MAX_UPLOAD_BYTES,
  OVERSIZE_UPLOAD_MESSAGE,
  TOTAL_OVERSIZE_UPLOAD_MESSAGE,
} from "@/lib/single-file-upload";

// One Cloud vision call (with fallback) under the shared provider deadline.
export const maxDuration = 300;
export const runtime = "nodejs";


const ALLOWED_MIME: Record<string, string> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
  "image/gif": "image/gif",
};

const EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

function resolveMimeType(file: File): string {
  const fromMime = ALLOWED_MIME[file.type.toLowerCase()];
  if (fromMime) return fromMime;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MIME[ext] ?? "image/png";
}

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string; shopId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    await getShopProfile(authCtx.client, params.workspaceId, params.shopId);

    const formData = await request.formData();
    const uploadedFiles: File[] = [];
    for (const value of formData.values()) {
      if (value instanceof File && value.size > 0) {
        uploadedFiles.push(value);
      }
    }

    if (uploadedFiles.length === 0 || uploadedFiles.length > 4) {
      return NextResponse.json(
        { error: "Upload between 1 and 4 inspiration image files." },
        { status: 400 }
      );
    }

    if (uploadedFiles.some((file) => file.size > MAX_UPLOAD_BYTES)) {
      return NextResponse.json({ error: OVERSIZE_UPLOAD_MESSAGE }, { status: 422 });
    }
    const totalBytes = uploadedFiles.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: TOTAL_OVERSIZE_UPLOAD_MESSAGE }, { status: 422 });
    }

    const images: InspoImage[] = await Promise.all(
      uploadedFiles.map(async (file) => ({
        buffer: Buffer.from(await file.arrayBuffer()),
        mimeType: resolveMimeType(file),
      }))
    );

    const { theme, creditsDeducted } = await analyzeInspoTheme(
      authCtx.client,
      params.workspaceId,
      images
    );

    return NextResponse.json({ ok: true, theme, creditsDeducted });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}
