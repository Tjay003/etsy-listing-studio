import { NextResponse } from "next/server";
import path from "node:path";
import { getApiAuthContext } from "@/lib/api-auth";
import { toHttpError } from "@/lib/http-errors";
import {
  getStorageService,
  LocalDiskStorageService,
} from "@/services/storage-service";

const EXTENSION_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

/**
 * Serves stored objects to members of the owning Workspace only. The R2 bucket
 * is private, so this route is the sole gate. Keys outside the caller's
 * `workspaces/<workspaceId>/` prefix return 404 (not 403) so key existence is
 * never revealed.
 */
export async function GET(
  request: Request,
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

  let workspaceId: string;
  try {
    ({ workspaceId } = await getApiAuthContext(request));
  } catch (err) {
    return toHttpError(err);
  }

  const key = segments.join("/");
  if (!workspaceId || !key.startsWith(`workspaces/${workspaceId}/`)) {
    return notFound();
  }

  const localDisk = new LocalDiskStorageService();

  try {
    let body: Buffer;
    let contentType: string | undefined;
    try {
      body = await localDisk.download(key);
      contentType = await localDisk.getContentType(key);
    } catch {
      const activeStorage = getStorageService();
      if (activeStorage instanceof LocalDiskStorageService) {
        throw new Error(`Object not found in storage: ${key}`);
      }
      body = await activeStorage.download(key);
    }

    const resolvedType =
      contentType ??
      EXTENSION_TYPES[path.extname(key).toLowerCase()] ??
      "application/octet-stream";
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": resolvedType,
        "Content-Length": String(body.length),
        "Cache-Control": "private, max-age=86400",
        Vary: "Cookie",
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.startsWith("Invalid storage key")) {
      return NextResponse.json({ error: "Invalid storage key" }, { status: 400 });
    }
    return notFound();
  }
}
