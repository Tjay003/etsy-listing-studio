import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchImageBuffer } from "@/lib/image-fetch";
import {
  setStorageServiceForTesting,
  MemoryStorageService,
} from "@/services/storage-service";

describe("image-fetch helpers", () => {
  let memoryStorage: MemoryStorageService;

  beforeEach(() => {
    memoryStorage = new MemoryStorageService();
    setStorageServiceForTesting(memoryStorage);
    vi.restoreAllMocks();
  });

  it("fetches remote CDN image via HTTP", async () => {
    const fakeData = Buffer.from("fake-cdn-image-bytes");
    const isolatedArrayBuffer = fakeData.buffer.slice(
      fakeData.byteOffset,
      fakeData.byteOffset + fakeData.byteLength
    );
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ "content-type": "image/jpeg" }),
      arrayBuffer: async () => isolatedArrayBuffer,
    });
    vi.stubGlobal("fetch", mockFetch);

    const result = await fetchImageBuffer({
      storageKind: "remote_cdn",
      remoteUrl: "https://ae01.alicdn.com/kf/S123456789.jpg",
    });

    expect(result.contentType).toBe("image/jpeg");
    expect(result.buffer.toString()).toBe("fake-cdn-image-bytes");
    expect(mockFetch).toHaveBeenCalledWith(
      "https://ae01.alicdn.com/kf/S123456789.jpg",
      expect.objectContaining({
        headers: expect.objectContaining({
          Referer: "https://www.aliexpress.com",
        }),
      })
    );
  });

  it("downloads image from R2 storage", async () => {
    const key = "workspaces/ws1/products/p1/raw/photo.png";
    await memoryStorage.upload({
      key,
      body: Buffer.from("r2-raw-bytes"),
      contentType: "image/png",
    });

    const result = await fetchImageBuffer({
      storageKind: "r2",
      r2Key: key,
    });

    expect(result.contentType).toBe("image/png");
    expect(result.buffer.toString()).toBe("r2-raw-bytes");
  });

  it("throws when storageKind is missing required keys", async () => {
    await expect(
      fetchImageBuffer({ storageKind: "remote_cdn" })
    ).rejects.toThrow("remoteUrl is required");

    await expect(
      fetchImageBuffer({ storageKind: "r2" })
    ).rejects.toThrow("r2Key is required");
  });
});
