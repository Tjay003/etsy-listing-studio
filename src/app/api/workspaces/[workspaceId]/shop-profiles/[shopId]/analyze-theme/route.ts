import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getShopProfile } from "@/services/shop-profile-service";
import { analyzeInspoTheme, type InspoImage } from "@/services/theme-analysis-service";
import { toHttpError } from "@/lib/http-errors";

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
  { params }: { params: { workspaceId: string; shopId: string } }
) {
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
