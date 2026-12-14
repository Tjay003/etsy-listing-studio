import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LocalDiskStorageService,
  createStorageService,
  MemoryStorageService,
} from "@/services/storage-service";
import { QuotaGuardedStorageService } from "@/services/storage-quota-service";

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

  it("stats an object's size and returns null for a missing key", async () => {
    const { svc } = makeService();
    await svc.upload({ key: "ws/prod/s.png", body: Buffer.from("12345"), contentType: "image/png" });
    expect(await svc.stat("ws/prod/s.png")).toEqual({ size: 5 });
    expect(await svc.stat("ws/prod/missing.png")).toBeNull();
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

  it("lists keys under a prefix with sizes, skipping .contenttype sidecars", async () => {
    const { svc } = makeService();
    await svc.upload({ key: "workspaces/a/products/p1/raw/0_a.jpg", body: Buffer.from("abc"), contentType: "image/jpeg" });
    await svc.upload({ key: "workspaces/a/products/p1/scenes/v.jpg", body: Buffer.from("12345") });
    await svc.upload({ key: "workspaces/a/products/p10/raw/0_b.jpg", body: Buffer.from("zz") });
    await svc.upload({ key: "misc/x.txt", body: Buffer.from("1") });

    const p1 = await svc.list("workspaces/a/products/p1/");
    expect(p1.sort((x, y) => x.key.localeCompare(y.key))).toEqual([
      { key: "workspaces/a/products/p1/raw/0_a.jpg", size: 3 },
      { key: "workspaces/a/products/p1/scenes/v.jpg", size: 5 },
    ]);
    const all = (await svc.list("")).map((i) => i.key).sort();
    expect(all).toEqual([
      "misc/x.txt",
      "workspaces/a/products/p1/raw/0_a.jpg",
      "workspaces/a/products/p1/scenes/v.jpg",
      "workspaces/a/products/p10/raw/0_b.jpg",
    ]);
    expect(all.some((k) => k.endsWith(".contenttype"))).toBe(false);
    expect(await svc.list("workspaces/none/")).toEqual([]);
  });

  it("never lists outside the root", async () => {
    const { svc } = makeService();
    await expect(svc.list("../")).rejects.toThrow(/Invalid storage key/);
    await expect(svc.list("a/../../")).rejects.toThrow(/Invalid storage key/);
  });

  it("keeps MemoryStorageService under NODE_ENV=test", () => {
    expect(createStorageService()).toBeInstanceOf(MemoryStorageService);
  });

  function withDevEnv(serviceKey: string | undefined, fn: () => void) {
    const keys = ["NODE_ENV", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME", "SUPABASE_SERVICE_ROLE_KEY"];
    const env = process.env as Record<string, string | undefined>;
    const prev = Object.fromEntries(keys.map((k) => [k, env[k]]));
    try {
      env.NODE_ENV = "development";
      delete env.R2_ACCESS_KEY_ID;
      delete env.R2_SECRET_ACCESS_KEY;
      delete env.R2_BUCKET_NAME;
      if (serviceKey === undefined) delete env.SUPABASE_SERVICE_ROLE_KEY;
      else env.SUPABASE_SERVICE_ROLE_KEY = serviceKey;
      fn();
    } finally {
      for (const k of keys) {
        if (prev[k] === undefined) delete env[k];
        else env[k] = prev[k];
      }
    }
  }

  it("uses bare LocalDiskStorageService outside test when R2 and the service_role key are unset", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    withDevEnv(undefined, () => {
      expect(createStorageService()).toBeInstanceOf(LocalDiskStorageService);
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("wraps LocalDiskStorageService in the quota guard when the service_role key is set", () => {
    withDevEnv("service-key", () => {
      expect(createStorageService()).toBeInstanceOf(QuotaGuardedStorageService);
    });
  });
});
