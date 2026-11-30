import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fetchImageBuffer,
  isAllowedImageUrl,
  MAX_REMOTE_IMAGE_BYTES,
} from "@/lib/image-fetch";
import { UnsupportedImageSourceError } from "@/services/errors";
import {
  setStorageServiceForTesting,
  MemoryStorageService,
} from "@/services/storage-service";

const WS = "ws1";
const CDN_URL = "https://ae01.alicdn.com/kf/S123456789.jpg";

function imageResponse(body: BodyInit | null, headers: Record<string, string> = {}) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "image/jpeg", ...headers },
  });
}

function redirectTo(location: string, status = 302) {
  return new Response(null, { status, headers: { location } });
}

/** A body that streams `total` bytes in 1 MB chunks without a Content-Length. */
function hugeStream(total: number) {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= total) {
        controller.close();
        return;
      }
      const chunk = new Uint8Array(Math.min(1024 * 1024, total - sent));
      sent += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
}

describe("fetchImageBuffer", () => {
  let memoryStorage: MemoryStorageService;
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    memoryStorage = new MemoryStorageService();
    setStorageServiceForTesting(memoryStorage);
    mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches an allowlisted supplier CDN image with a timeout and manual redirects", async () => {
    mockFetch.mockResolvedValue(imageResponse("fake-cdn-image-bytes"));

    const result = await fetchImageBuffer({
      storageKind: "remote_cdn",
      remoteUrl: CDN_URL,
      workspaceId: WS,
    });

    expect(result.contentType).toBe("image/jpeg");
    expect(result.buffer.toString()).toBe("fake-cdn-image-bytes");
    expect(mockFetch).toHaveBeenCalledWith(
      CDN_URL,
      expect.objectContaining({
        redirect: "manual",
        signal: expect.any(AbortSignal),
        headers: expect.objectContaining({ Referer: "https://www.aliexpress.com" }),
      })
    );
  });

  it("rejects the cloud metadata address without fetching", async () => {
    await expect(
      fetchImageBuffer({
        storageKind: "remote_cdn",
        remoteUrl: "http://169.254.169.254/latest/meta-data/",
        workspaceId: WS,
      })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects plain http even on an allowlisted host", async () => {
    await expect(
      fetchImageBuffer({
        storageKind: "remote_cdn",
        remoteUrl: "http://ae01.alicdn.com/kf/x.jpg",
        workspaceId: WS,
      })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects an allowlisted host that redirects to localhost", async () => {
    mockFetch.mockResolvedValueOnce(redirectTo("http://localhost:3000/secret"));

    await expect(
      fetchImageBuffer({ storageKind: "remote_cdn", remoteUrl: CDN_URL, workspaceId: WS })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("follows up to two redirects between allowlisted hosts", async () => {
    mockFetch
      .mockResolvedValueOnce(redirectTo("https://img.aliexpress-media.com/a.jpg"))
      .mockResolvedValueOnce(redirectTo("/b.jpg", 301))
      .mockResolvedValueOnce(imageResponse("final"));

    const result = await fetchImageBuffer({
      storageKind: "remote_cdn",
      remoteUrl: CDN_URL,
      workspaceId: WS,
    });

    expect(result.buffer.toString()).toBe("final");
    expect(mockFetch.mock.calls.map((c) => c[0])).toEqual([
      CDN_URL,
      "https://img.aliexpress-media.com/a.jpg",
      "https://img.aliexpress-media.com/b.jpg",
    ]);
  });

  it("rejects a third redirect", async () => {
    mockFetch
      .mockResolvedValueOnce(redirectTo("https://a.alicdn.com/1.jpg"))
      .mockResolvedValueOnce(redirectTo("https://b.alicdn.com/2.jpg"))
      .mockResolvedValueOnce(redirectTo("https://c.alicdn.com/3.jpg"));

    await expect(
      fetchImageBuffer({ storageKind: "remote_cdn", remoteUrl: CDN_URL, workspaceId: WS })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("rejects a declared Content-Length over 15 MB", async () => {
    mockFetch.mockResolvedValue(
      imageResponse("x", { "content-length": String(20 * 1024 * 1024) })
    );

    await expect(
      fetchImageBuffer({ storageKind: "remote_cdn", remoteUrl: CDN_URL, workspaceId: WS })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
  });

  it("aborts a 20 MB body streamed without a Content-Length", async () => {
    const total = 20 * 1024 * 1024;
    mockFetch.mockResolvedValue(imageResponse(hugeStream(total)));

    await expect(
      fetchImageBuffer({ storageKind: "remote_cdn", remoteUrl: CDN_URL, workspaceId: WS })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
    expect(MAX_REMOTE_IMAGE_BYTES).toBe(15 * 1024 * 1024);
  });

  it("rejects a non-image content type", async () => {
    mockFetch.mockResolvedValue(
      new Response("<html></html>", { headers: { "content-type": "text/html" } })
    );

    await expect(
      fetchImageBuffer({ storageKind: "remote_cdn", remoteUrl: CDN_URL, workspaceId: WS })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
  });

  it("downloads an r2 image under the row's own workspace prefix", async () => {
    const key = `workspaces/${WS}/products/p1/raw/photo.png`;
    await memoryStorage.upload({
      key,
      body: Buffer.from("r2-raw-bytes"),
      contentType: "image/png",
    });

    const result = await fetchImageBuffer({ storageKind: "r2", r2Key: key, workspaceId: WS });

    expect(result.contentType).toBe("image/png");
    expect(result.buffer.toString()).toBe("r2-raw-bytes");
  });

  it("rejects an r2 key from another workspace", async () => {
    const key = "workspaces/ws2/products/p1/raw/photo.png";
    await memoryStorage.upload({ key, body: Buffer.from("theirs") });

    await expect(
      fetchImageBuffer({ storageKind: "r2", r2Key: key, workspaceId: WS })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
    await expect(
      fetchImageBuffer({ storageKind: "r2", r2Key: `workspaces/${WS}x/p.png`, workspaceId: WS })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
    await expect(
      fetchImageBuffer({ storageKind: "r2", r2Key: key, workspaceId: null })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
  });

  it("throws when storageKind is missing required keys", async () => {
    await expect(
      fetchImageBuffer({ storageKind: "remote_cdn", workspaceId: WS })
    ).rejects.toThrow("remoteUrl is required");

    await expect(
      fetchImageBuffer({ storageKind: "r2", workspaceId: WS })
    ).rejects.toThrow("r2Key is required");
  });
});

describe("isAllowedImageUrl", () => {
  it("accepts https supplier CDN hosts and subdomains", () => {
    expect(isAllowedImageUrl("https://ae01.alicdn.com/kf/a.jpg")).toBe(true);
    expect(isAllowedImageUrl("https://alicdn.com/a.jpg")).toBe(true);
    expect(isAllowedImageUrl("https://ae-pic-a1.aliexpress-media.com/a.jpg")).toBe(true);
    expect(isAllowedImageUrl("https://www.aliexpress.com/a.jpg")).toBe(true);
    expect(isAllowedImageUrl("https://www.aliexpress.us/a.jpg")).toBe(true);
  });

  it("rejects lookalike hosts, other schemes and garbage", () => {
    expect(isAllowedImageUrl("https://alicdn.com.evil.test/a.jpg")).toBe(false);
    expect(isAllowedImageUrl("https://evilalicdn.com/a.jpg")).toBe(false);
    expect(isAllowedImageUrl("http://ae01.alicdn.com/a.jpg")).toBe(false);
    expect(isAllowedImageUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedImageUrl("https://user@127.0.0.1/a.jpg")).toBe(false);
    expect(isAllowedImageUrl("not a url")).toBe(false);
  });
});
