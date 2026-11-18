import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LocalDiskStorageService,
  createStorageService,
  MemoryStorageService,
} from "@/services/storage-service";

describe("LocalDiskStorageService", () => {
  const dirs: string[] = [];
  function makeService() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "local-storage-"));
    dirs.push(dir);
    return { dir, svc: new LocalDiskStorageService(dir) };
  }

  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it("uploads, downloads, and deletes nested keys", async () => {
    const { dir, svc } = makeService();
    const res = await svc.upload({
      key: "ws/prod/a.png",
      body: Buffer.from("abc"),
      contentType: "image/png",
    });
    expect(res.publicUrl).toBe("/api/storage/ws/prod/a.png");
    expect((await svc.download("ws/prod/a.png")).toString()).toBe("abc");
    expect(await svc.getContentType("ws/prod/a.png")).toBe("image/png");

    await svc.delete("ws/prod/a.png");
    expect(existsSync(path.join(dir, "ws/prod/a.png"))).toBe(false);
    await expect(svc.download("ws/prod/a.png")).rejects.toThrow(/not found/i);
  });

  it("rejects path traversal keys", async () => {
    const { svc } = makeService();
    await expect(
      svc.upload({ key: "../escape.txt", body: Buffer.from("x") })
    ).rejects.toThrow(/Invalid storage key/);
    await expect(svc.download("a/../../escape.txt")).rejects.toThrow(
      /Invalid storage key/
    );
  });

  it("keeps MemoryStorageService under NODE_ENV=test", () => {
    expect(createStorageService()).toBeInstanceOf(MemoryStorageService);
  });

  it("uses LocalDiskStorageService outside test when R2 env vars are unset", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAccess = process.env.R2_ACCESS_KEY_ID;
    const prevSecret = process.env.R2_SECRET_ACCESS_KEY;
    const prevBucket = process.env.R2_BUCKET_NAME;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "development";
      delete process.env.R2_ACCESS_KEY_ID;
      delete process.env.R2_SECRET_ACCESS_KEY;
      delete process.env.R2_BUCKET_NAME;
      expect(createStorageService()).toBeInstanceOf(LocalDiskStorageService);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
      if (prevAccess !== undefined) process.env.R2_ACCESS_KEY_ID = prevAccess;
      if (prevSecret !== undefined) process.env.R2_SECRET_ACCESS_KEY = prevSecret;
      if (prevBucket !== undefined) process.env.R2_BUCKET_NAME = prevBucket;
    }
  });
});
