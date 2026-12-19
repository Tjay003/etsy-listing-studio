import { describe, expect, it, vi } from "vitest";
import { cloneProductsToShop } from "@/services/cross-shop-clone-service";
import { NotFoundError, StorageQuotaExceededError, UnsupportedImageSourceError, ValidationError } from "@/services/errors";
import { MemoryStorageService } from "@/services/storage-service";
import {
  MemoryStorageUsageStore,
  QuotaGuardedStorageService,
} from "@/services/storage-quota-service";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const SHOP_A = "aaaa1111-1111-4111-8111-111111111111";
const SHOP_B = "bbbb2222-2222-4222-8222-222222222222";
const SHOP_C = "cccc3333-3333-4333-8333-333333333333";
const SHOP_OTHER_WS = "dddd4444-4444-4444-8444-444444444444";

interface ShopRow {
  id: string;
  workspace_id: string;
  shop_name: string;
  next_item_number: number;
}

interface ProductRow {
  id: string;
  workspace_id: string;
  shop_profile_id: string;
  item_number: number;
  source_key: string;
  source_url: string | null;
  source_product_id: string | null;
  source_domain: string | null;
  title: string;
  supplier_price: string | null;
  quotation_price: string | null;
  custom_listing_price?: string | null;
  specs: Record<string, unknown>;
  description_text: string;
  reference_image_id: string | null;
  sizing_image_ids: string[];
  notes: string;
  status: string;
  edited_photos_ready: boolean;
  last_synced_at: string | null;
  trashed_at: string | null;
  product_group_id: string | null;
  cloned_from_product_id: string | null;
  created_at: string;
}

interface ImageRow {
  id: string;
  product_id: string;
  workspace_id: string;
  role: "main" | "variation" | "description";
  sort_index: number;
  storage_kind: "remote_cdn" | "r2";
  remote_url: string | null;
  r2_key: string | null;
  variation_name: string | null;
}

function createMockDb(seed?: {
  shops?: ShopRow[];
  products?: ProductRow[];
  images?: ImageRow[];
}) {
  const shops: ShopRow[] = [...(seed?.shops ?? [])];
  const products: ProductRow[] = [...(seed?.products ?? [])];
  const images: ImageRow[] = [...(seed?.images ?? [])];
  let idSeq = 1;
  const nextId = (prefix: string) =>
    `${prefix}0000000-0000-4000-8000-${String(idSeq++).padStart(12, "0")}`;

  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];

  function tableRows(table: string): Record<string, unknown>[] {
    if (table === "shop_profiles") return shops as unknown as Record<string, unknown>[];
    if (table === "source_products") return products as unknown as Record<string, unknown>[];
    if (table === "product_images") return images as unknown as Record<string, unknown>[];
    throw new Error(`Unexpected table: ${table}`);
  }

  function matches(
    row: Record<string, unknown>,
    filters: Array<{ op: string; col: string; val: unknown }>
  ): boolean {
    return filters.every((f) => {
      const v = row[f.col];
      if (f.op === "eq") return v === f.val;
      if (f.op === "in") return Array.isArray(f.val) && f.val.includes(v);
      if (f.op === "is") return f.val === null ? v === null : v === f.val;
      return true;
    });
  }

  const db = {
    async rpc(fn: string, args: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      if (fn === "next_item_number") {
        const shop = shops.find((s) => s.id === args.p_shop_profile_id);
        if (!shop) return { data: null, error: { message: "Shop not found" } };
        const assigned = shop.next_item_number;
        shop.next_item_number += 1;
        return { data: assigned, error: null };
      }
      throw new Error(`Unexpected RPC: ${fn}`);
    },
    from(table: string) {
      let mode: "select" | "insert" | "update" | "delete" = "select";
      let payload: unknown = null;
      let orderCol: string | null = null;
      let orderAsc = true;
      let expectSingle: "single" | "maybeSingle" | null = null;
      const filters: Array<{ op: string; col: string; val: unknown }> = [];

      const execute = () => {
        const rows = tableRows(table);
        if (mode === "select") {
          let matched = rows.filter((r) => matches(r, filters)).map((r) => ({ ...r }));
          if (orderCol) {
            matched.sort((a, b) => {
              const av = a[orderCol!] as number;
              const bv = b[orderCol!] as number;
              return orderAsc ? av - bv : bv - av;
            });
          }
          if (expectSingle === "maybeSingle") {
            return { data: matched[0] ?? null, error: null };
          }
          if (expectSingle === "single") {
            return matched[0]
              ? { data: matched[0], error: null }
              : { data: null, error: { message: "Row not found" } };
          }
          return { data: matched, error: null };
        }

        if (mode === "insert") {
          const items = Array.isArray(payload) ? payload : [payload];
          const inserted: Record<string, unknown>[] = [];
          for (const item of items) {
            const rec = {
              id: nextId(table === "product_images" ? "img" : "prd"),
              created_at: new Date().toISOString(),
              ...(item as Record<string, unknown>),
            };
            rows.push(rec);
            inserted.push({ ...rec });
          }
          if (expectSingle === "single") {
            return { data: inserted[0], error: null };
          }
          return { data: inserted, error: null };
        }

        if (mode === "update") {
          const updated: Record<string, unknown>[] = [];
          for (const row of rows) {
            if (matches(row, filters)) {
              Object.assign(row, payload as Record<string, unknown>);
              updated.push({ ...row });
            }
          }
          if (expectSingle === "maybeSingle") {
            return { data: updated[0] ?? null, error: null };
          }
          if (expectSingle === "single") {
            return updated[0]
              ? { data: updated[0], error: null }
              : { data: null, error: { message: "Row not found" } };
          }
          return { data: updated, error: null };
        }

        if (mode === "delete") {
          for (let i = rows.length - 1; i >= 0; i--) {
            if (matches(rows[i], filters)) {
              rows.splice(i, 1);
            }
          }
          return { data: null, error: null };
        }

        return { data: null, error: null };
      };

      const chain = {
        select() {
          return chain;
        },
        insert(data: unknown) {
          mode = "insert";
          payload = data;
          return chain;
        },
        update(data: unknown) {
          mode = "update";
          payload = data;
          return chain;
        },
        delete() {
          mode = "delete";
          return chain;
        },
        eq(col: string, val: unknown) {
          filters.push({ op: "eq", col, val });
          return chain;
        },
        in(col: string, val: unknown) {
          filters.push({ op: "in", col, val });
          return chain;
        },
        is(col: string, val: unknown) {
          filters.push({ op: "is", col, val });
          return chain;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderCol = col;
          orderAsc = opts?.ascending !== false;
          return chain;
        },
        maybeSingle() {
          expectSingle = "maybeSingle";
          return Promise.resolve(execute());
        },
        single() {
          expectSingle = "single";
          return Promise.resolve(execute());
        },
        then(resolve: (val: unknown) => void) {
          resolve(execute());
        },
      };

      return chain;
    },
  };

  return { db: db as never, shops, products, images, rpcCalls };
}

function makeProduct(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    workspace_id: WS_A,
    shop_profile_id: SHOP_A,
    item_number: 1,
    source_key: "aliexpress:1005001",
    source_url: "https://www.aliexpress.com/item/1005001.html",
    source_product_id: "1005001",
    source_domain: "aliexpress.com",
    title: "Ceramic Mug",
    supplier_price: "$4.50",
    quotation_price: "$24.00",
    specs: { Material: "Ceramic" },
    description_text: "Handmade mug",
    reference_image_id: null,
    sizing_image_ids: [],
    notes: "Fragile",
    status: "published",
    edited_photos_ready: true,
    last_synced_at: "2026-12-01T00:00:00Z",
    trashed_at: null,
    product_group_id: null,
    cloned_from_product_id: null,
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function baseShops(): ShopRow[] {
  return [
    { id: SHOP_A, workspace_id: WS_A, shop_name: "Shop Alpha", next_item_number: 10 },
    { id: SHOP_B, workspace_id: WS_A, shop_name: "Shop Beta", next_item_number: 1 },
    { id: SHOP_C, workspace_id: WS_A, shop_name: "Shop Gamma", next_item_number: 5 },
    { id: SHOP_OTHER_WS, workspace_id: WS_B, shop_name: "Other WS Shop", next_item_number: 1 },
  ];
}

describe("cloneProductsToShop", () => {
  it("validates empty product ids, missing target shop, missing/trashed sources, and same-shop clones", async () => {
    const prodA = makeProduct({ id: "p-a" });
    const trashed = makeProduct({
      id: "p-trash",
      source_key: "aliexpress:999",
      trashed_at: "2026-12-02T00:00:00Z",
    });
    const otherWsProd = makeProduct({
      id: "p-ws-b",
      workspace_id: WS_B,
      shop_profile_id: SHOP_OTHER_WS,
    });
    const { db } = createMockDb({
      shops: baseShops(),
      products: [prodA, trashed, otherWsProd],
    });

    await expect(
      cloneProductsToShop(db, {
        workspaceId: WS_A,
        sourceProductIds: ["   ", ""],
        targetShopProfileId: SHOP_B,
      })
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      cloneProductsToShop(db, {
        workspaceId: WS_A,
        sourceProductIds: ["p-a"],
        targetShopProfileId: SHOP_OTHER_WS,
      })
    ).rejects.toThrow(NotFoundError);

    await expect(
      cloneProductsToShop(db, {
        workspaceId: WS_A,
        sourceProductIds: ["p-trash"],
        targetShopProfileId: SHOP_B,
      })
    ).rejects.toThrow(NotFoundError);

    await expect(
      cloneProductsToShop(db, {
        workspaceId: WS_A,
        sourceProductIds: ["p-ws-b"],
        targetShopProfileId: SHOP_B,
      })
    ).rejects.toThrow(NotFoundError);

    await expect(
      cloneProductsToShop(db, {
        workspaceId: WS_A,
        sourceProductIds: ["p-a"],
        targetShopProfileId: SHOP_A,
      })
    ).rejects.toThrow("Target shop must be different from the source shop");
  });

  it("clones remote_cdn product with clean state, deduplicated ids, remapped refs, and 3-shop lineage", async () => {
    const img1Id = "img-src-1";
    const img2Id = "img-src-2";
    const img3Id = "img-src-3";
    const prodA = makeProduct({
      id: "p-a",
      reference_image_id: img2Id,
      sizing_image_ids: [img1Id, img3Id],
    });
    const { db, products, images } = createMockDb({
      shops: baseShops(),
      products: [prodA],
      images: [
        {
          id: img2Id,
          product_id: "p-a",
          workspace_id: WS_A,
          role: "variation",
          sort_index: 1,
          storage_kind: "remote_cdn",
          remote_url: "https://ae01.alicdn.com/kf/2.jpg",
          r2_key: null,
          variation_name: "Sand",
        },
        {
          id: img1Id,
          product_id: "p-a",
          workspace_id: WS_A,
          role: "main",
          sort_index: 0,
          storage_kind: "remote_cdn",
          remote_url: "https://ae01.alicdn.com/kf/1.jpg",
          r2_key: null,
          variation_name: null,
        },
        {
          id: img3Id,
          product_id: "p-a",
          workspace_id: WS_A,
          role: "description",
          sort_index: 2,
          storage_kind: "remote_cdn",
          remote_url: "https://ae01.alicdn.com/kf/3.jpg",
          r2_key: null,
          variation_name: null,
        },
      ],
    });

    const storage = new MemoryStorageService();
    const uploadSpy = vi.spyOn(storage, "upload");

    // Shop A -> Shop B (duplicate id in sourceProductIds is deduplicated)
    const resB = await cloneProductsToShop(db, {
      workspaceId: WS_A,
      sourceProductIds: ["p-a", "p-a"],
      targetShopProfileId: SHOP_B,
      storage,
    });

    expect(uploadSpy).not.toHaveBeenCalled();
    expect(resB.targetShopProfileId).toBe(SHOP_B);
    expect(resB.targetShopName).toBe("Shop Beta");
    expect(resB.copiedCount).toBe(1);
    expect(resB.skippedCount).toBe(0);
    expect(resB.copied[0]).toMatchObject({
      sourceProductId: "p-a",
      title: "Ceramic Mug",
      itemNumber: 1,
      itemNumberFormatted: "#001",
    });

    const groupId = resB.copied[0].productGroupId;
    expect(groupId).toBeTruthy();
    expect(prodA.product_group_id).toBe(groupId);

    const cloneB = products.find((p) => p.id === resB.copied[0].targetProductId)!;
    expect(cloneB).toMatchObject({
      workspace_id: WS_A,
      shop_profile_id: SHOP_B,
      item_number: 1,
      source_key: "aliexpress:1005001",
      title: "Ceramic Mug",
      supplier_price: "$4.50",
      quotation_price: "$24.00",
      specs: { Material: "Ceramic" },
      description_text: "Handmade mug",
      notes: "Fragile",
      status: "draft",
      edited_photos_ready: false,
      last_synced_at: null,
      trashed_at: null,
      product_group_id: groupId,
      cloned_from_product_id: "p-a",
    });

    const cloneBImages = images
      .filter((i) => i.product_id === cloneB.id)
      .sort((a, b) => a.sort_index - b.sort_index);
    expect(cloneBImages).toHaveLength(3);
    expect(cloneB.reference_image_id).toBe(cloneBImages[1].id);
    expect(cloneB.sizing_image_ids).toEqual([cloneBImages[0].id, cloneBImages[2].id]);

    // Shop B -> Shop C shares the same groupId and records immediate parent B
    const resC = await cloneProductsToShop(db, {
      workspaceId: WS_A,
      sourceProductIds: [cloneB.id],
      targetShopProfileId: SHOP_C,
      storage,
    });

    expect(resC.copiedCount).toBe(1);
    expect(resC.copied[0].itemNumber).toBe(5);
    expect(resC.copied[0].productGroupId).toBe(groupId);
    const cloneC = products.find((p) => p.id === resC.copied[0].targetProductId)!;
    expect(cloneC.cloned_from_product_id).toBe(cloneB.id);
    expect(cloneC.product_group_id).toBe(groupId);

    // Cloning Shop A -> Shop C now skips because groupId already exists in Shop C
    const resDup = await cloneProductsToShop(db, {
      workspaceId: WS_A,
      sourceProductIds: ["p-a"],
      targetShopProfileId: SHOP_C,
      storage,
    });
    expect(resDup.copiedCount).toBe(0);
    expect(resDup.skipped).toEqual([
      {
        sourceProductId: "p-a",
        title: "Ceramic Mug",
        targetProductId: cloneC.id,
        reason: "already_exists",
        inTrash: false,
        targetStatus: "draft",
      },
    ]);
  });

  it("duplicates manual R2 objects under target product prefix with fresh manual source_key", async () => {
    const prodManId = "30000000-0000-4000-8000-000000000001";
    const r2Key0 = `workspaces/${WS_A}/products/${prodManId}/raw/0_front.jpg`;
    const r2Key1 = `workspaces/${WS_A}/products/${prodManId}/raw/1_detail.png`;
    const prodMan = makeProduct({
      id: prodManId,
      source_key: "manual:11111111-0000-4000-8000-000000000000",
      source_domain: "manual",
      source_product_id: null,
      reference_image_id: "img-m0",
      sizing_image_ids: ["img-m1"],
    });

    const { db, products, images } = createMockDb({
      shops: baseShops(),
      products: [prodMan],
      images: [
        {
          id: "img-m0",
          product_id: prodManId,
          workspace_id: WS_A,
          role: "main",
          sort_index: 0,
          storage_kind: "r2",
          remote_url: null,
          r2_key: r2Key0,
          variation_name: null,
        },
        {
          id: "img-m1",
          product_id: prodManId,
          workspace_id: WS_A,
          role: "main",
          sort_index: 1,
          storage_kind: "r2",
          remote_url: null,
          r2_key: r2Key1,
          variation_name: null,
        },
      ],
    });

    const inner = new MemoryStorageService();
    const store = new MemoryStorageUsageStore({
      quotaBytes: 10_000,
      bucketMaxBytes: 100_000,
      bucketMaxObjects: 100,
    });
    const guarded = new QuotaGuardedStorageService(inner, store);
    await guarded.upload({ key: r2Key0, body: Buffer.from("jpg-bytes"), contentType: "image/jpeg" });
    await guarded.upload({ key: r2Key1, body: Buffer.from("png-bytes-123"), contentType: "image/png" });

    const res = await cloneProductsToShop(db, {
      workspaceId: WS_A,
      sourceProductIds: [prodManId],
      targetShopProfileId: SHOP_B,
      storage: guarded,
    });

    expect(res.copiedCount).toBe(1);
    const clone = products.find((p) => p.id === res.copied[0].targetProductId)!;
    expect(clone.source_key).toMatch(/^manual:/);
    expect(clone.source_key).not.toBe(prodMan.source_key);

    const cloneImages = images.filter((i) => i.product_id === clone.id);
    expect(cloneImages).toHaveLength(2);
    expect(cloneImages[0].r2_key).toBe(
      `workspaces/${WS_A}/products/${clone.id}/raw/0_0_front.jpg`
    );
    expect(cloneImages[1].r2_key).toBe(
      `workspaces/${WS_A}/products/${clone.id}/raw/1_1_detail.png`
    );
    expect(clone.reference_image_id).toBe(cloneImages[0].id);
    expect(clone.sizing_image_ids).toEqual([cloneImages[1].id]);

    // Deleting original source R2 objects leaves the clone's objects intact.
    await guarded.delete(r2Key0);
    await guarded.delete(r2Key1);
    expect((await guarded.download(cloneImages[0].r2_key!)).toString()).toBe("jpg-bytes");
    expect((await guarded.download(cloneImages[1].r2_key!)).toString()).toBe("png-bytes-123");
  });

  it("aborts the entire batch pre-flight when R2 quota would be exceeded, leaving zero DB/R2 side effects", async () => {
    const prodBigId = "40000000-0000-4000-8000-000000000001";
    const r2Key = `workspaces/${WS_A}/products/${prodBigId}/raw/0_photo.jpg`;
    const prodBig = makeProduct({
      id: prodBigId,
      source_key: "manual:22222222-0000-4000-8000-000000000000",
    });
    const prodRemote = makeProduct({
      id: "p-rem",
      source_key: "aliexpress:777",
    });

    const { db, products, rpcCalls } = createMockDb({
      shops: baseShops(),
      products: [prodBig, prodRemote],
      images: [
        {
          id: "img-big",
          product_id: prodBigId,
          workspace_id: WS_A,
          role: "main",
          sort_index: 0,
          storage_kind: "r2",
          remote_url: null,
          r2_key: r2Key,
          variation_name: null,
        },
      ],
    });

    const inner = new MemoryStorageService();
    const store = new MemoryStorageUsageStore({
      quotaBytes: 100,
      bucketMaxBytes: 10_000,
      bucketMaxObjects: 100,
    });
    const guarded = new QuotaGuardedStorageService(inner, store);
    await guarded.upload({ key: r2Key, body: Buffer.from(Buffer.alloc(60)) });
    const uploadSpy = vi.spyOn(guarded, "upload");

    await expect(
      cloneProductsToShop(db, {
        workspaceId: WS_A,
        sourceProductIds: ["p-rem", prodBigId],
        targetShopProfileId: SHOP_B,
        storage: guarded,
      })
    ).rejects.toBeInstanceOf(StorageQuotaExceededError);

    expect(uploadSpy).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(0);
    expect(products).toHaveLength(2);
    expect(prodRemote.product_group_id).toBeNull();
    expect(prodBig.product_group_id).toBeNull();
    expect(await store.get(WS_A)).toEqual({ bytes: 60, objects: 1 });
  });

  it("skips existing active and trashed target matches while copying remaining items", async () => {
    const groupShared = "99999999-9999-4999-8999-999999999999";
    const srcActiveDup = makeProduct({
      id: "src-active-dup",
      source_key: "aliexpress:101",
      title: "Already Live",
    });
    const srcTrashedDup = makeProduct({
      id: "src-trash-dup",
      source_key: "manual:src-1",
      product_group_id: groupShared,
      title: "In Target Trash",
    });
    const srcFresh = makeProduct({
      id: "src-fresh",
      source_key: "aliexpress:103",
      title: "Fresh Item",
    });

    const existingInTarget = makeProduct({
      id: "tgt-active",
      shop_profile_id: SHOP_B,
      source_key: "aliexpress:101",
      status: "approved",
      title: "Already Live",
    });
    const trashedInTarget = makeProduct({
      id: "tgt-trash",
      shop_profile_id: SHOP_B,
      source_key: "manual:tgt-1",
      product_group_id: groupShared,
      status: "draft",
      trashed_at: "2026-12-05T00:00:00Z",
      title: "In Target Trash",
    });

    const { db } = createMockDb({
      shops: baseShops(),
      products: [srcActiveDup, srcTrashedDup, srcFresh, existingInTarget, trashedInTarget],
    });

    const res = await cloneProductsToShop(db, {
      workspaceId: WS_A,
      sourceProductIds: ["src-active-dup", "src-trash-dup", "src-fresh"],
      targetShopProfileId: SHOP_B,
    });

    expect(res.copiedCount).toBe(1);
    expect(res.skippedCount).toBe(2);
    expect(res.skippedInTrashCount).toBe(1);
    expect(res.copied[0].sourceProductId).toBe("src-fresh");
    expect(res.skipped).toEqual([
      {
        sourceProductId: "src-active-dup",
        title: "Already Live",
        targetProductId: "tgt-active",
        reason: "already_exists",
        inTrash: false,
        targetStatus: "approved",
      },
      {
        sourceProductId: "src-trash-dup",
        title: "In Target Trash",
        targetProductId: "tgt-trash",
        reason: "in_trash",
        inTrash: true,
        targetStatus: "draft",
      },
    ]);
  });

  it("cleans up uploaded R2 objects and cloned product row if an upload fails mid-product", async () => {
    const prodFailId = "50000000-0000-4000-8000-000000000001";
    const k0 = `workspaces/${WS_A}/products/${prodFailId}/raw/0_a.jpg`;
    const k1 = `workspaces/${WS_A}/products/${prodFailId}/raw/1_b.jpg`;
    const prod = makeProduct({
      id: prodFailId,
      source_key: "manual:33333333-0000-4000-8000-000000000000",
    });

    const { db, products } = createMockDb({
      shops: baseShops(),
      products: [prod],
      images: [
        {
          id: "i0",
          product_id: prodFailId,
          workspace_id: WS_A,
          role: "main",
          sort_index: 0,
          storage_kind: "r2",
          remote_url: null,
          r2_key: k0,
          variation_name: null,
        },
        {
          id: "i1",
          product_id: prodFailId,
          workspace_id: WS_A,
          role: "main",
          sort_index: 1,
          storage_kind: "r2",
          remote_url: null,
          r2_key: k1,
          variation_name: null,
        },
      ],
    });

    const inner = new MemoryStorageService();
    const store = new MemoryStorageUsageStore({
      quotaBytes: 10_000,
      bucketMaxBytes: 100_000,
      bucketMaxObjects: 100,
    });
    const guarded = new QuotaGuardedStorageService(inner, store);
    await guarded.upload({ key: k0, body: Buffer.alloc(15) });
    await guarded.upload({ key: k1, body: Buffer.alloc(20) });

    let copyAttempts = 0;
    const origCopy = guarded.copyObject.bind(guarded);
    vi.spyOn(guarded, "copyObject").mockImplementation(async (p) => {
      copyAttempts++;
      if (copyAttempts === 2) throw new Error("Simulated R2 failure");
      return origCopy(p);
    });

    await expect(
      cloneProductsToShop(db, {
        workspaceId: WS_A,
        sourceProductIds: [prodFailId],
        targetShopProfileId: SHOP_B,
        storage: guarded,
      })
    ).rejects.toThrow("Simulated R2 failure");

    expect(products).toHaveLength(1);
    expect(await inner.list(`workspaces/${WS_A}/products/`)).toHaveLength(2);
    expect(await store.get(WS_A)).toEqual({ bytes: 35, objects: 2 });
  });

  it("rejects a foreign or cross-workspace r2_key before calling storage.stat or storage.download", async () => {
    const prodId = "60000000-0000-4000-8000-000000000001";
    const foreignKey = `workspaces/${WS_B}/products/70000000-0000-4000-8000-000000000001/raw/0_secret.jpg`;
    const prod = makeProduct({
      id: prodId,
      source_key: "manual:44444444-0000-4000-8000-000000000000",
    });

    const { db, products, rpcCalls } = createMockDb({
      shops: baseShops(),
      products: [prod],
      images: [
        {
          id: "img-foreign",
          product_id: prodId,
          workspace_id: WS_A,
          role: "main",
          sort_index: 0,
          storage_kind: "r2",
          remote_url: null,
          r2_key: foreignKey,
          variation_name: null,
        },
      ],
    });

    const storage = new MemoryStorageService();
    await storage.upload({ key: foreignKey, body: Buffer.from("secret-data") });
    const statSpy = vi.spyOn(storage, "stat");
    const downloadSpy = vi.spyOn(storage, "download");

    await expect(
      cloneProductsToShop(db, {
        workspaceId: WS_A,
        sourceProductIds: [prodId],
        targetShopProfileId: SHOP_B,
        storage,
      })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);

    expect(statSpy).not.toHaveBeenCalled();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(0);
    expect(products).toHaveLength(1);
  });

  it("preserves quotation_price and clears custom_listing_price to null when cloning", async () => {
    const prodId = "60000000-0000-4000-8000-000000000009";
    const prod = makeProduct({
      id: prodId,
      quotation_price: "$18.50",
      custom_listing_price: "59.00",
    });

    const { db, products } = createMockDb({
      shops: baseShops(),
      products: [prod],
      images: [],
    });

    const result = await cloneProductsToShop(db, {
      workspaceId: WS_A,
      sourceProductIds: [prodId],
      targetShopProfileId: SHOP_B,
      storage: new MemoryStorageService(),
    });

    expect(result.copied).toHaveLength(1);
    const cloned = products.find((p) => p.id === result.copied[0].targetProductId)!;
    expect(cloned.quotation_price).toBe("$18.50");
    expect(cloned.custom_listing_price).toBeNull();
  });

  it("uses server-side storage.copyObject without download/upload and preserves sort_index order", async () => {
    const prodId = "60000000-0000-4000-8000-000000000010";
    const key0 = `workspaces/${WS_A}/products/${prodId}/raw/0_first.jpg`;
    const key1 = `workspaces/${WS_A}/products/${prodId}/raw/1_second.jpg`;
    const prod = makeProduct({
      id: prodId,
      reference_image_id: "img-1",
      sizing_image_ids: ["img-0"],
    });
    const { db, images, products } = createMockDb({
      shops: baseShops(),
      products: [prod],
      images: [
        {
          id: "img-0",
          product_id: prodId,
          workspace_id: WS_A,
          role: "main",
          sort_index: 0,
          storage_kind: "r2",
          remote_url: null,
          r2_key: key0,
          variation_name: null,
        },
        {
          id: "img-1",
          product_id: prodId,
          workspace_id: WS_A,
          role: "variation",
          sort_index: 1,
          storage_kind: "r2",
          remote_url: null,
          r2_key: key1,
          variation_name: "Oak",
        },
      ],
    });

    const storage = new MemoryStorageService();
    await storage.upload({ key: key0, body: Buffer.from("img-zero") });
    await storage.upload({ key: key1, body: Buffer.from("img-one") });
    const copySpy = vi.spyOn(storage, "copyObject");
    const downloadSpy = vi.spyOn(storage, "download");
    const uploadSpy = vi.spyOn(storage, "upload");

    const result = await cloneProductsToShop(db, {
      workspaceId: WS_A,
      sourceProductIds: [prodId],
      targetShopProfileId: SHOP_B,
      storage,
    });

    expect(copySpy).toHaveBeenCalledTimes(2);
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(uploadSpy).not.toHaveBeenCalled();

    const targetId = result.copied[0].targetProductId;
    const clonedImgs = images
      .filter((i) => i.product_id === targetId)
      .sort((a, b) => a.sort_index - b.sort_index);
    expect(clonedImgs).toHaveLength(2);
    expect(clonedImgs[0].r2_key).toContain("0_first.jpg");
    expect(clonedImgs[1].r2_key).toContain("1_second.jpg");
    const clonedProd = products.find((p) => p.id === targetId)!;
    expect(clonedProd.reference_image_id).toBe(clonedImgs[1].id);
    expect(clonedProd.sizing_image_ids).toEqual([clonedImgs[0].id]);
  });
});
