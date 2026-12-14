import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { MemoryStorageService } from "@/services/storage-service";
import {
  deleteProductObjects,
  isKeyInProductPrefix,
  productPrefix,
} from "@/services/storage-delete";
import { ValidationError } from "@/services/errors";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const P2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";

const p1Key = (name: string) => `workspaces/${WS_A}/products/${P1}/scenes/${name}`;

describe("productPrefix", () => {
  it("builds the product prefix with a trailing slash", () => {
    expect(productPrefix(WS_A, P1)).toBe(`workspaces/${WS_A}/products/${P1}/`);
  });

  it.each(["", "ws-1", "../x", `${WS_A}/..`])("rejects a non-UUID id %j", (bad) => {
    expect(() => productPrefix(bad, P1)).toThrow(ValidationError);
    expect(() => productPrefix(WS_A, bad)).toThrow(ValidationError);
  });
});

describe("isKeyInProductPrefix", () => {
  it("accepts only keys strictly inside the product prefix", () => {
    expect(isKeyInProductPrefix(p1Key("a.jpg"), WS_A, P1)).toBe(true);
    expect(isKeyInProductPrefix(`workspaces/${WS_A}/products/${P1}/`, WS_A, P1)).toBe(false);
    expect(isKeyInProductPrefix(`workspaces/${WS_A}/products/${P1}0/x.jpg`, WS_A, P1)).toBe(false);
    expect(isKeyInProductPrefix(`workspaces/${WS_A}/products/${P1}/../${P2}/x.jpg`, WS_A, P1)).toBe(false);
    expect(isKeyInProductPrefix(`workspaces/${WS_A}/products/${P1}/scenes\\x.jpg`, WS_A, P1)).toBe(false);
  });
});

describe("deleteProductObjects", () => {
  let storage: MemoryStorageService;
  let deleteSpy: MockInstance<(key: string) => Promise<void>>;
  let logSpy: MockInstance<typeof console.log>;
  let warnSpy: MockInstance<typeof console.warn>;
  const originalDryRun = process.env.STORAGE_DELETE_DRY_RUN;

  beforeEach(() => {
    storage = new MemoryStorageService();
    deleteSpy = vi.spyOn(storage, "delete");
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    delete process.env.STORAGE_DELETE_DRY_RUN;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalDryRun === undefined) delete process.env.STORAGE_DELETE_DRY_RUN;
    else process.env.STORAGE_DELETE_DRY_RUN = originalDryRun;
  });

  const goodKeys = [p1Key("one.jpg"), p1Key("two.jpg")];
  const badKeys = [
    `workspaces/${WS_A}/products/${P1}0/scenes/lookalike.jpg`, // p-1 vs p-10
    `workspaces/${WS_A}/products/${P2}/scenes/other-product.jpg`,
    `workspaces/${WS_B}/products/${P1}/scenes/other-workspace.jpg`,
    `workspaces/${WS_A}/products/${P1}/../${P2}/x.jpg`,
    `workspaces/${WS_A}/products/${P1}/scenes\\back.jpg`,
    `workspaces/${WS_A}/products/${P1}/`,
  ];

  it("deletes only keys inside the product prefix and skips the rest", async () => {
    const result = await deleteProductObjects(storage, {
      workspaceId: WS_A,
      productId: P1,
      keys: [...goodKeys, ...badKeys],
      reason: "reset",
    });

    expect(deleteSpy.mock.calls.map((c) => c[0])).toEqual(goodKeys);
    expect(result).toEqual({ deleted: 2, skipped: badKeys.length, failed: 0, dryRun: false });
    expect(warnSpy).toHaveBeenCalledTimes(badKeys.length);
    const lines = logSpy.mock.calls.map((c) => String(c[0]));
    expect(lines).toEqual([
      `[storage-delete] ws=${WS_A} product=${P1} keys=2 skipped=${badKeys.length} failed=0 dryRun=false reason=reset`,
    ]);
  });

  it.each(["", "ws-1", "../x"])("throws on a non-UUID id %j before any delete", async (bad) => {
    await expect(
      deleteProductObjects(storage, { workspaceId: bad, productId: P1, keys: goodKeys, reason: "reset" })
    ).rejects.toThrow(ValidationError);
    await expect(
      deleteProductObjects(storage, { workspaceId: WS_A, productId: bad, keys: goodKeys, reason: "reset" })
    ).rejects.toThrow(ValidationError);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("dry run by option deletes nothing and still logs", async () => {
    const result = await deleteProductObjects(storage, {
      workspaceId: WS_A,
      productId: P1,
      keys: goodKeys,
      reason: "variant",
      dryRun: true,
    });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(result).toEqual({ deleted: 2, skipped: 0, failed: 0, dryRun: true });
    expect(String(logSpy.mock.calls[0]?.[0])).toBe(
      `[storage-delete] ws=${WS_A} product=${P1} keys=2 skipped=0 failed=0 dryRun=true reason=variant`
    );
  });

  it("dry run by STORAGE_DELETE_DRY_RUN=true deletes nothing and still logs", async () => {
    process.env.STORAGE_DELETE_DRY_RUN = "true";
    const result = await deleteProductObjects(storage, {
      workspaceId: WS_A,
      productId: P1,
      keys: goodKeys,
      reason: "reset",
    });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(result.dryRun).toBe(true);
    expect(String(logSpy.mock.calls[0]?.[0])).toContain("dryRun=true");
    expect(String(logSpy.mock.calls[0]?.[0])).toMatch(/^\[storage-delete\] /);
  });

  it("keeps going when one delete rejects and reports failed=1", async () => {
    deleteSpy.mockImplementationOnce(async () => {
      throw new Error("boom");
    });
    const keys = [p1Key("a.jpg"), p1Key("b.jpg"), p1Key("c.jpg")];
    const result = await deleteProductObjects(storage, {
      workspaceId: WS_A,
      productId: P1,
      keys,
      reason: "reset",
    });
    expect(deleteSpy).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ deleted: 2, skipped: 0, failed: 1, dryRun: false });
    expect(String(logSpy.mock.calls.at(-1)?.[0])).toContain("keys=2 skipped=0 failed=1");
  });
});

describe("deleteProductObjects without keys (prefix listing mode)", () => {
  let storage: MemoryStorageService;
  let deleteSpy: MockInstance<(key: string) => Promise<void>>;
  let logSpy: MockInstance<typeof console.log>;
  const P10 = `${P1}0`; // look-alike: P1 is a prefix of it

  const p1Keys = [p1Key("one.jpg"), `workspaces/${WS_A}/products/${P1}/raw/0_a.jpg`];
  const otherKeys = [
    `workspaces/${WS_A}/products/${P10}/scenes/lookalike.jpg`,
    `workspaces/${WS_A}/products/${P2}/scenes/other-product.jpg`,
    `workspaces/${WS_B}/products/${P1}/scenes/other-workspace.jpg`,
  ];

  beforeEach(async () => {
    storage = new MemoryStorageService();
    for (const key of [...p1Keys, ...otherKeys]) {
      await storage.upload({ key, body: Buffer.alloc(10) });
    }
    deleteSpy = vi.spyOn(storage, "delete");
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  it("lists the product prefix and deletes only that product's objects", async () => {
    const listSpy = vi.spyOn(storage, "list");
    const result = await deleteProductObjects(storage, {
      workspaceId: WS_A,
      productId: P1,
      reason: "trash-purge",
    });

    expect(listSpy).toHaveBeenCalledWith(`workspaces/${WS_A}/products/${P1}/`);
    expect(deleteSpy.mock.calls.map((c) => c[0]).sort()).toEqual([...p1Keys].sort());
    expect(result).toEqual({ deleted: 2, bytes: 20, skipped: 0, failed: 0, dryRun: false });
    for (const key of otherKeys) expect(await storage.stat(key)).not.toBeNull();
    expect(String(logSpy.mock.calls.at(-1)?.[0])).toBe(
      `[storage-delete] ws=${WS_A} product=${P1} keys=2 bytes=20 skipped=0 failed=0 dryRun=false reason=trash-purge`
    );
  });

  it("re-checks listed keys and skips any outside the prefix", async () => {
    vi.spyOn(storage, "list").mockResolvedValue([
      { key: p1Key("one.jpg"), size: 10 },
      { key: otherKeys[0]!, size: 10 },
      { key: `workspaces/${WS_A}/products/${P1}/../${P2}/x.jpg`, size: 1 },
    ]);
    const result = await deleteProductObjects(storage, {
      workspaceId: WS_A,
      productId: P1,
      reason: "trash-purge",
    });
    expect(deleteSpy.mock.calls.map((c) => c[0])).toEqual([p1Key("one.jpg")]);
    expect(result.skipped).toBe(2);
  });

  it("dry run lists but deletes nothing and logs", async () => {
    const result = await deleteProductObjects(storage, {
      workspaceId: WS_A,
      productId: P1,
      reason: "trash-purge",
      dryRun: true,
    });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(result).toEqual({ deleted: 2, bytes: 20, skipped: 0, failed: 0, dryRun: true });
    expect(String(logSpy.mock.calls.at(-1)?.[0])).toContain("keys=2 bytes=20 skipped=0 failed=0 dryRun=true");
  });
});
