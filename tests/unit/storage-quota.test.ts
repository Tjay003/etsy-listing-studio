import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStorageService } from "@/services/storage-service";
import {
  MemoryStorageUsageStore,
  QuotaGuardedStorageService,
  assertWorkspaceHasRoom,
  workspaceIdFromKey,
} from "@/services/storage-quota-service";
import { StorageQuotaExceededError, ValidationError } from "@/services/errors";
import { formatStorageFullMessage } from "@/lib/storage-format";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const keyA = (n: string) => `workspaces/${WS_A}/products/p/raw/${n}.jpg`;
const keyB = (n: string) => `workspaces/${WS_B}/products/p/raw/${n}.jpg`;

function setup(limits: { quotaBytes: number; bucketMaxBytes?: number; bucketMaxObjects?: number }) {
  const inner = new MemoryStorageService();
  const store = new MemoryStorageUsageStore({
    quotaBytes: limits.quotaBytes,
    bucketMaxBytes: limits.bucketMaxBytes ?? 10_000,
    bucketMaxObjects: limits.bucketMaxObjects ?? 1_000,
  });
  const guarded = new QuotaGuardedStorageService(inner, store);
  const uploadSpy = vi.spyOn(inner, "upload");
  return { inner, store, guarded, uploadSpy };
}

describe("QuotaGuardedStorageService", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("refuses an upload past the Workspace quota without blocking another Workspace", async () => {
    const { guarded, uploadSpy, store } = setup({ quotaBytes: 100 });
    await guarded.upload({ key: keyA("1"), body: Buffer.alloc(60) });

    const err = await guarded.upload({ key: keyA("2"), body: Buffer.alloc(60) }).catch((e) => e);
    expect(err).toBeInstanceOf(StorageQuotaExceededError);
    expect(err.reason).toBe("workspace_quota");
    expect(err.usedBytes).toBe(60);
    expect(err.quotaBytes).toBe(100);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect((await store.get(WS_A)).bytes).toBe(60);

    await expect(guarded.upload({ key: keyB("1"), body: Buffer.alloc(60) })).resolves.toBeTruthy();
    expect((await store.get(WS_B)).bytes).toBe(60);
  });

  it("refuses an upload past the bucket ceiling across Workspaces", async () => {
    const { guarded } = setup({ quotaBytes: 1_000, bucketMaxBytes: 100 });
    await guarded.upload({ key: keyA("1"), body: Buffer.alloc(60) });
    const err = await guarded.upload({ key: keyB("1"), body: Buffer.alloc(60) }).catch((e) => e);
    expect(err).toBeInstanceOf(StorageQuotaExceededError);
    expect(err.reason).toBe("bucket_ceiling");
  });

  it("refuses an upload past the bucket object ceiling", async () => {
    const { guarded } = setup({ quotaBytes: 1_000, bucketMaxObjects: 1 });
    await guarded.upload({ key: keyA("1"), body: Buffer.alloc(1) });
    const err = await guarded.upload({ key: keyB("1"), body: Buffer.alloc(1) }).catch((e) => e);
    expect(err.reason).toBe("bucket_ceiling");
  });

  it("gives the bytes back when the inner upload fails", async () => {
    const { guarded, uploadSpy, store } = setup({ quotaBytes: 100 });
    await guarded.upload({ key: keyA("1"), body: Buffer.alloc(10) });
    uploadSpy.mockRejectedValueOnce(new Error("R2 down"));
    await expect(guarded.upload({ key: keyA("2"), body: Buffer.alloc(30) })).rejects.toThrow("R2 down");
    expect(await store.get(WS_A)).toEqual({ bytes: 10, objects: 1 });
  });

  it("subtracts the real object size on delete, and 0 for a missing key", async () => {
    const { guarded, store } = setup({ quotaBytes: 100 });
    await guarded.upload({ key: keyA("1"), body: Buffer.alloc(25) });
    await guarded.upload({ key: keyA("2"), body: Buffer.alloc(15) });
    await guarded.delete(keyA("1"));
    expect(await store.get(WS_A)).toEqual({ bytes: 15, objects: 1 });
    await guarded.delete(keyA("missing"));
    expect(await store.get(WS_A)).toEqual({ bytes: 15, objects: 1 });
  });

  it.each(["products/x.jpg", "workspaces/not-a-uuid/x", `workspaces/${WS_A}`, `workspaces/${WS_A}/`])(
    "refuses key %j outside a Workspace and uploads nothing",
    async (key) => {
      const { guarded, uploadSpy } = setup({ quotaBytes: 100 });
      await expect(guarded.upload({ key, body: Buffer.alloc(1) })).rejects.toThrow(ValidationError);
      expect(uploadSpy).not.toHaveBeenCalled();
    }
  );

  it("passes download, stat and getPublicUrl through", async () => {
    const { guarded, inner } = setup({ quotaBytes: 100 });
    await inner.upload({ key: keyA("1"), body: Buffer.from("abc") });
    expect((await guarded.download(keyA("1"))).toString()).toBe("abc");
    expect(await guarded.stat(keyA("1"))).toEqual({ size: 3 });
    expect(await guarded.stat(keyA("nope"))).toBeNull();
    expect(guarded.getPublicUrl(keyA("1"))).toBe(inner.getPublicUrl(keyA("1")));
  });
});

describe("workspaceIdFromKey", () => {
  it("returns the Workspace uuid", () => {
    expect(workspaceIdFromKey(keyA("1"))).toBe(WS_A);
  });
  it("throws for keys outside a Workspace", () => {
    expect(() => workspaceIdFromKey("workspaces/../x")).toThrow("Storage key must be inside a workspace");
  });
});

describe("assertWorkspaceHasRoom", () => {
  it("is a no-op when storage is not quota-guarded", async () => {
    await expect(assertWorkspaceHasRoom(new MemoryStorageService(), WS_A, 10 ** 12)).resolves.toBeUndefined();
  });

  it("throws StorageQuotaExceededError when the estimate would pass the quota, without changing the counter", async () => {
    const { guarded, store } = setup({ quotaBytes: 100 });
    await guarded.upload({ key: keyA("1"), body: Buffer.alloc(80) });
    await expect(assertWorkspaceHasRoom(guarded, WS_A, 20)).resolves.toBeUndefined();
    const err = await assertWorkspaceHasRoom(guarded, WS_A, 21).catch((e) => e);
    expect(err).toBeInstanceOf(StorageQuotaExceededError);
    expect(err.reason).toBe("workspace_quota");
    expect(err.usedBytes).toBe(80);
    expect(await store.get(WS_A)).toEqual({ bytes: 80, objects: 1 });
    await expect(assertWorkspaceHasRoom(guarded, WS_B, 100)).resolves.toBeUndefined();
  });
});

describe("formatStorageFullMessage", () => {
  const GB = 1024 ** 3;
  it("formats used with one decimal and the quota with none", () => {
    expect(formatStorageFullMessage(2 * GB, 2 * GB)).toBe(
      "Storage full: 2.0 of 2 GB used. Empty Trash or delete old products"
    );
    expect(formatStorageFullMessage(1.95 * GB, 2 * GB)).toBe(
      "Storage full: 2.0 of 2 GB used. Empty Trash or delete old products"
    );
    expect(formatStorageFullMessage(0, 2 * GB)).toBe(
      "Storage full: 0.0 of 2 GB used. Empty Trash or delete old products"
    );
  });
});

describe("QuotaGuardedStorageService.copyObject", () => {
  it("reserves bytes and objects on copyObject and rolls back on inner failure", async () => {
    const { guarded, store } = setup({ quotaBytes: 200 });
    await guarded.upload({ key: keyA("src"), body: Buffer.alloc(60) });
    await guarded.copyObject({
      sourceKey: keyA("src"),
      destinationKey: keyA("dst"),
      knownSizeBytes: 60,
    });
    expect(await store.get(WS_A)).toEqual({ bytes: 120, objects: 2 });

    await expect(
      guarded.copyObject({
        sourceKey: keyA("missing"),
        destinationKey: keyA("dst-fail"),
        knownSizeBytes: 40,
      })
    ).rejects.toThrow(/Object not found/);
    expect(await store.get(WS_A)).toEqual({ bytes: 120, objects: 2 });
  });
});
