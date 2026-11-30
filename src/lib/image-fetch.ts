import { getStorageService } from "@/services/storage-service";
import { UnsupportedImageSourceError } from "@/services/errors";

export interface ImageFetchSource {
  storageKind: "remote_cdn" | "r2" | string;
  remoteUrl?: string | null;
  r2Key?: string | null;
  /**
   * Workspace of the row being processed. Required (may be null) so every
   * caller decides it explicitly; `r2` keys outside
   * `workspaces/<workspaceId>/` are refused, and a missing id refuses all.
   */
  workspaceId: string | null | undefined;
}

export interface ImageFetchResult {
  buffer: Buffer;
  contentType: string;
}

/** Supplier CDN hosts (same list as the extension manifest). Subdomains allowed. */
export const ALLOWED_IMAGE_HOSTS = [
  "alicdn.com",
  "aliexpress-media.com",
  "aliexpress.com",
  "aliexpress.us",
] as const;

export const MAX_REMOTE_IMAGE_BYTES = 15 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 2;

/** True when `url` is an `https:` URL on an allowlisted supplier CDN host. */
export function isAllowedImageUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_IMAGE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/**
 * Returns an allowlisted https URL for a supplier image, upgrading `http:` and
 * protocol-relative (`//host/...`) links, or null when it is still not allowed.
 */
export function normalizeSupplierImageUrl(url: string): string | null {
  if (typeof url !== "string") return null;
  let candidate = url.trim();
  if (candidate.startsWith("//")) candidate = `https:${candidate}`;
  else if (/^http:\/\//i.test(candidate)) candidate = `https://${candidate.slice(7)}`;
  return isAllowedImageUrl(candidate) ? candidate : null;
}

function assertAllowed(url: string): void {
  if (!isAllowedImageUrl(url)) {
    throw new UnsupportedImageSourceError(
      "Image URL must be https on a supported supplier CDN"
    );
  }
}

async function readCapped(res: Response): Promise<Buffer> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_REMOTE_IMAGE_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw new UnsupportedImageSourceError("Remote image exceeds the 15 MB limit");
  }
  if (!res.body) return Buffer.alloc(0);

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_REMOTE_IMAGE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new UnsupportedImageSourceError("Remote image exceeds the 15 MB limit");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function fetchRemoteImage(remoteUrl: string): Promise<ImageFetchResult> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let url = remoteUrl;

  for (let hop = 0; ; hop += 1) {
    assertAllowed(url);
    const res = await fetch(url, {
      redirect: "manual",
      signal,
      headers: {
        Referer: "https://www.aliexpress.com",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!location || hop >= MAX_REDIRECTS) {
        throw new UnsupportedImageSourceError("Remote image redirected too many times");
      }
      url = new URL(location, url).toString();
      continue;
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Failed to fetch remote image: ${res.status} ${res.statusText}`);
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!contentType.startsWith("image/")) {
      await res.body?.cancel().catch(() => undefined);
      throw new UnsupportedImageSourceError("Remote URL did not return an image");
    }

    return { buffer: await readCapped(res), contentType };
  }
}

export async function fetchImageBuffer(
  source: ImageFetchSource
): Promise<ImageFetchResult> {
  if (source.storageKind === "remote_cdn") {
    if (!source.remoteUrl) {
      throw new Error("remoteUrl is required for remote_cdn storage kind");
    }
    return fetchRemoteImage(source.remoteUrl);
  }

  if (source.storageKind === "r2") {
    if (!source.r2Key) {
      throw new Error("r2Key is required for r2 storage kind");
    }
    if (!source.workspaceId || !source.r2Key.startsWith(`workspaces/${source.workspaceId}/`)) {
      throw new UnsupportedImageSourceError("Storage key is outside this workspace");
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
