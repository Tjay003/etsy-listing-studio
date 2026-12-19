import { describe, it, expect, beforeEach } from "vitest";
import { CopyObjectCommand, ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";
import {
  LocalDiskStorageService,
  MemoryStorageService,
  S3StorageService,
  createStorageService,
  encodeS3CopySource,
  type StorageService,
} from "@/services/storage-service";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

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

describe("StorageService.list", () => {
  it("S3 list sends Prefix and follows ContinuationToken across pages", async () => {
    const sent: ListObjectsV2Command[] = [];
    const mockS3 = {
      send: async (cmd: ListObjectsV2Command) => {
        sent.push(cmd);
        if (!cmd.input.ContinuationToken) {
          return {
            Contents: [
              { Key: "workspaces/a/1.jpg", Size: 10 },
              { Key: "workspaces/a/2.jpg", Size: 20 },
            ],
            IsTruncated: true,
            NextContinuationToken: "page-2",
          };
        }
        return { Contents: [{ Key: "workspaces/b/3.jpg", Size: 5 }], IsTruncated: false };
      },
    } as unknown as S3Client;

    const r2 = new S3StorageService({
      accessKeyId: "k",
      secretAccessKey: "s",
      bucketName: "b",
      s3Client: mockS3,
    });

    const items = await r2.list("workspaces/");
    expect(items).toEqual([
      { key: "workspaces/a/1.jpg", size: 10 },
      { key: "workspaces/a/2.jpg", size: 20 },
      { key: "workspaces/b/3.jpg", size: 5 },
    ]);
    expect(sent).toHaveLength(2);
    expect(sent.every((c) => c instanceof ListObjectsV2Command)).toBe(true);
    expect(sent[0]!.input.Prefix).toBe("workspaces/");
    expect(sent[0]!.input.Bucket).toBe("b");
    expect(sent[1]!.input.ContinuationToken).toBe("page-2");
  });

  it("Memory list filters by prefix with sizes", async () => {
    const mem = new MemoryStorageService();
    await mem.upload({ key: "workspaces/a/p-1/x.jpg", body: Buffer.alloc(3) });
    await mem.upload({ key: "workspaces/a/p-10/y.jpg", body: Buffer.alloc(4) });
    await mem.upload({ key: "misc/z", body: Buffer.alloc(1) });
    expect(await mem.list("workspaces/a/p-1/")).toEqual([{ key: "workspaces/a/p-1/x.jpg", size: 3 }]);
    expect((await mem.list("")).map((i) => i.key).sort()).toEqual([
      "misc/z",
      "workspaces/a/p-1/x.jpg",
      "workspaces/a/p-10/y.jpg",
    ]);
  });
});

describe("StorageService.copyObject", () => {
  it("encodes each S3 CopySource segment without escaping slashes", () => {
    expect(
      encodeS3CopySource("my bucket", "workspaces/ws-1/raw/0_Side Table (100%).jpg")
    ).toBe("my%20bucket/workspaces/ws-1/raw/0_Side%20Table%20(100%25).jpg");
  });

  it("S3 copyObject sends CopyObjectCommand with encoded CopySource and contentType", async () => {
    const sent: CopyObjectCommand[] = [];
    const mockS3 = {
      send: async (cmd: CopyObjectCommand) => {
        sent.push(cmd);
        return {};
      },
    } as unknown as S3Client;

    const r2 = new S3StorageService({
      accessKeyId: "k",
      secretAccessKey: "s",
      bucketName: "etsy-assets",
      publicBaseUrl: "https://cdn.example.com",
      s3Client: mockS3,
    });

    const res = await r2.copyObject({
      sourceKey: "workspaces/ws-1/products/p1/raw/0_a b.jpg",
      destinationKey: "workspaces/ws-1/products/p2/raw/0_a b.jpg",
      contentType: "image/jpeg",
    });

    expect(res).toEqual({
      key: "workspaces/ws-1/products/p2/raw/0_a b.jpg",
      publicUrl: "https://cdn.example.com/workspaces/ws-1/products/p2/raw/0_a b.jpg",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toBeInstanceOf(CopyObjectCommand);
    expect(sent[0]!.input).toMatchObject({
      Bucket: "etsy-assets",
      CopySource: "etsy-assets/workspaces/ws-1/products/p1/raw/0_a%20b.jpg",
      Key: "workspaces/ws-1/products/p2/raw/0_a b.jpg",
      ContentType: "image/jpeg",
      MetadataDirective: "REPLACE",
    });
  });

  it("Memory and LocalDisk copyObject duplicate bytes independently", async () => {
    const mem = new MemoryStorageService();
    await mem.upload({ key: "workspaces/a/src.jpg", body: Buffer.from("hello") });
    await mem.copyObject({
      sourceKey: "workspaces/a/src.jpg",
      destinationKey: "workspaces/a/dst.jpg",
    });
    expect((await mem.download("workspaces/a/dst.jpg")).toString()).toBe("hello");

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "els-copy-"));
    try {
      const disk = new LocalDiskStorageService(tmpRoot);
      await disk.upload({
        key: "workspaces/a/src.jpg",
        body: Buffer.from("disk-bytes"),
        contentType: "image/jpeg",
      });
      await disk.copyObject({
        sourceKey: "workspaces/a/src.jpg",
        destinationKey: "workspaces/a/dst.jpg",
      });
      expect((await disk.download("workspaces/a/dst.jpg")).toString()).toBe("disk-bytes");
      expect(await disk.getContentType("workspaces/a/dst.jpg")).toBe("image/jpeg");
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
