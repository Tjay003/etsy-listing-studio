import { NextResponse } from "next/server";
import path from "node:path";
import { LocalDiskStorageService } from "@/services/storage-service";

const EXTENSION_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

export async function GET(
  _request: Request,
  { params }: { params: { key: string[] } }
) {
  const segments = (params.key ?? []).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });

  if (
    segments.length === 0 ||
    segments.some(
      (s) => s === ".." || s === "." || s === "" || /[\\/]/.test(s) || s.includes("\0")
    )
  ) {
    return NextResponse.json({ error: "Invalid storage key" }, { status: 400 });
  }

  const key = segments.join("/");
  const storage = new LocalDiskStorageService();

  try {
    const body = await storage.download(key);
    const contentType =
      (await storage.getContentType(key)) ??
      EXTENSION_TYPES[path.extname(key).toLowerCase()] ??
      "application/octet-stream";
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(body.length),
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.startsWith("Invalid storage key")) {
      return NextResponse.json({ error: "Invalid storage key" }, { status: 400 });
    }
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
