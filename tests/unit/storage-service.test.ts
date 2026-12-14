import { describe, it, expect, beforeEach } from "vitest";
import { ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";
import {
  MemoryStorageService,
  S3StorageService,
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

  it("blocks S3 uploads exceeding maxObjectBytes before calling R2", async () => {
    let sendCalled = false;
    const mockS3 = {
      send: async () => {
        sendCalled = true;
        return {};
      },
    } as unknown as S3Client;

    const r2 = new S3StorageService({
      accessKeyId: "k",
      secretAccessKey: "s",
      bucketName: "b",
      maxObjectBytes: 10,
      s3Client: mockS3,
    });

    await expect(
      r2.upload({ key: "a.jpg", body: Buffer.alloc(11) })
    ).rejects.toThrow("exceeds per-file limit");
    expect(sendCalled).toBe(false);
  });

  it("never lists the bucket on upload or delete", async () => {
    const sent: unknown[] = [];
    const mockS3 = {
      send: async (cmd: unknown) => {
        sent.push(cmd);
        return {};
      },
    } as unknown as S3Client;

    const r2 = new S3StorageService({
      accessKeyId: "k",
      secretAccessKey: "s",
      bucketName: "b",
      s3Client: mockS3,
    });

    await r2.upload({ key: "a.jpg", body: Buffer.alloc(20) });
    await r2.upload({ key: "b.jpg", body: Buffer.alloc(20) });
    await r2.delete("a.jpg");
    await r2.upload({ key: "c.jpg", body: Buffer.alloc(20) });

    expect(sent).toHaveLength(4);
    expect(sent.some((cmd) => cmd instanceof ListObjectsV2Command)).toBe(false);
  });

  it("stats an S3 object via HeadObject and returns null on NotFound", async () => {
    const mockS3 = {
      send: async (cmd: { input: { Key: string } }) => {
        if (cmd.input.Key === "missing.jpg") {
          throw Object.assign(new Error("NotFound"), {
            name: "NotFound",
            $metadata: { httpStatusCode: 404 },
          });
        }
        return { ContentLength: 42 };
      },
    } as unknown as S3Client;

    const r2 = new S3StorageService({
      accessKeyId: "k",
      secretAccessKey: "s",
      bucketName: "b",
      s3Client: mockS3,
    });

    expect(await r2.stat("there.jpg")).toEqual({ size: 42 });
    expect(await r2.stat("missing.jpg")).toBeNull();
  });

  it("stats MemoryStorageService objects by buffer length", async () => {
    await storage.upload({ key: "k.txt", body: Buffer.from("hello") });
    expect(await storage.stat("k.txt")).toEqual({ size: 5 });
    expect(await storage.stat("nope.txt")).toBeNull();
  });

  it("defaults S3StorageService.getPublicUrl to /api/storage proxy when publicBaseUrl is unset", () => {
    const r2 = new S3StorageService({
      accessKeyId: "k",
      secretAccessKey: "s",
      bucketName: "b",
    });
    expect(r2.getPublicUrl("/ws/1/scene.png")).toBe("/api/storage/ws/1/scene.png");
  });
});
