import { getStorageService } from "@/services/storage-service";

export interface ImageFetchSource {
  storageKind: "remote_cdn" | "r2" | string;
  remoteUrl?: string | null;
  r2Key?: string | null;
}

export interface ImageFetchResult {
  buffer: Buffer;
  contentType: string;
}

export async function fetchImageBuffer(
  source: ImageFetchSource
): Promise<ImageFetchResult> {
  if (source.storageKind === "remote_cdn") {
    if (!source.remoteUrl) {
      throw new Error("remoteUrl is required for remote_cdn storage kind");
    }

    const res = await fetch(source.remoteUrl, {
      headers: {
        Referer: "https://www.aliexpress.com",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });

    if (!res.ok) {
      throw new Error(
        `Failed to fetch remote image from ${source.remoteUrl}: ${res.status} ${res.statusText}`
      );
    }

    const arrayBuffer = await res.arrayBuffer();
    const contentType =
      res.headers.get("content-type") || "image/jpeg";

    return {
      buffer: Buffer.from(arrayBuffer),
      contentType,
    };
  }

  if (source.storageKind === "r2") {
    if (!source.r2Key) {
      throw new Error("r2Key is required for r2 storage kind");
    }

    const storage = getStorageService();
    const buffer = await storage.download(source.r2Key);

    // Infer content type from file extension
    const ext = source.r2Key.split(".").pop()?.toLowerCase();
    let contentType = "application/octet-stream";
    if (ext === "jpg" || ext === "jpeg") contentType = "image/jpeg";
    else if (ext === "png") contentType = "image/png";
    else if (ext === "webp") contentType = "image/webp";

    return {
      buffer,
      contentType,
    };
  }

  throw new Error(`Unsupported storage kind: ${source.storageKind}`);
}
