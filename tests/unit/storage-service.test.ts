import { describe, it, expect, beforeEach } from "vitest";
import {
  MemoryStorageService,
  createStorageService,
  type StorageService,
} from "@/services/storage-service";

describe("StorageService", () => {
  let storage: StorageService;

  beforeEach(() => {
    storage = new MemoryStorageService();
  });

  it("uploads, downloads, and retrieves public URL in memory", async () => {
    const key = "workspaces/ws-1/products/p-1/raw/photo_1.jpg";
    const body = Buffer.from("fake-jpeg-data");

    const result = await storage.upload({
      key,
      body,
      contentType: "image/jpeg",
    });

    expect(result.key).toBe(key);
    expect(result.publicUrl).toContain(key);

    const downloaded = await storage.download(key);
    expect(downloaded.toString()).toBe("fake-jpeg-data");

    const publicUrl = storage.getPublicUrl(key);
    expect(publicUrl).toBe(result.publicUrl);
  });

  it("deletes stored objects and throws on downloading non-existent keys", async () => {
    const key = "test/file.txt";
    await storage.upload({
      key,
      body: Buffer.from("hello"),
      contentType: "text/plain",
    });

    await storage.delete(key);

    await expect(storage.download(key)).rejects.toThrow("Object not found");
  });

  it("creates MemoryStorageService by default when R2 environment is not configured", () => {
    const defaultStorage = createStorageService();
    expect(defaultStorage).toBeInstanceOf(MemoryStorageService);
  });
});
