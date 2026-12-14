import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { adminClient, createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { MemoryStorageService } from "@/services/storage-service";
import { purgeExpiredTrash, purgeProductForever } from "@/services/trash-purge-service";
import { trashCutoff } from "@/lib/trash-retention";
import type { Db } from "@/services/errors";

// The purge looks at every Workspace, and the local database is shared with
// `pnpm dev`. "Now" is in 2001, so only rows this file trashed back then qualify.
const NOW = new Date("2001-06-30T03:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

describe("trash purge (local Supabase)", () => {
  const admin = adminClient();
  const db = admin as unknown as Db;
  let storage: MemoryStorageService;

  beforeEach(() => {
    storage = new MemoryStorageService();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  async function operatorShop() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const shop = await createShopProfile(op.client, workspaceId, { shop_name: "Trash Test Shop" });
    return { op, workspaceId, shopId: shop.id };
  }

  async function addProduct(
    shop: Awaited<ReturnType<typeof operatorShop>>,
    title: string,
    trashedAt: string | null
  ) {
    const { product } = await ingestAliExpressProduct(shop.op.client, {
      workspaceId: shop.workspaceId,
      shopProfileId: shop.shopId,
      sourceProductId: randomUUID(),
      title,
      mainImages: [`https://ae01.alicdn.com/kf/${randomUUID()}.jpg`],
    });
    const prefix = `workspaces/${shop.workspaceId}/products/${product.id}`;
    const keys = [`${prefix}/raw/0_a.jpg`, `${prefix}/scenes/one.jpg`];
    for (const key of keys) await storage.upload({ key, body: Buffer.alloc(10) });
    const { error: sceneErr } = await admin.from("scene_variants").insert({
      workspace_id: shop.workspaceId,
      product_id: product.id,
      provider: "openai-gpt-image",
      model_id: "test",
      r2_key: keys[1],
      public_url: "https://example.test/one.jpg",
    });
    expect(sceneErr).toBeNull();
    const { error } = await admin.from("source_products").update({ trashed_at: trashedAt }).eq("id", product.id);
    expect(error).toBeNull();
    return { id: product.id, workspaceId: shop.workspaceId, keys };
  }

  async function snapshot(p: { id: string; keys: string[] }) {
    const count = async (table: string, col: string) =>
      (await admin.from(table).select("id", { count: "exact", head: true }).eq(col, p.id)).count;
    return {
      row: await count("source_products", "id"),
      images: await count("product_images", "product_id"),
      scenes: await count("scene_variants", "product_id"),
      objects: (await Promise.all(p.keys.map((k) => storage.stat(k)))).filter(Boolean).length,
    };
  }
  const INTACT = { row: 1, images: 1, scenes: 1, objects: 2 };
  const GONE = { row: 0, images: 0, scenes: 0, objects: 0 };

  it("purges products past 30 days with their cascades and objects, and nothing else", async () => {
    const a = await operatorShop();
    const b = await operatorShop();
    const old = await addProduct(a, "P-old", daysAgo(31));
    const young = await addProduct(a, "P-young", daysAgo(29));
    const live = await addProduct(a, "P-live", null);
    const oldB = await addProduct(b, "P-old-B", daysAgo(40));

    const preview = await purgeExpiredTrash(db, storage, { now: NOW, dryRun: true });
    expect(preview.products.map((p) => p.productId)).toEqual(expect.arrayContaining([old.id, oldB.id]));
    expect(await snapshot(old)).toEqual(INTACT);

    const res = await purgeExpiredTrash(db, storage, { now: NOW });
    expect(res.failed).toBe(0);
    expect(res.purged).toBeGreaterThanOrEqual(2);
    expect(await snapshot(old)).toEqual(GONE);
    expect(await snapshot(oldB)).toEqual(GONE);
    expect(await snapshot(young)).toEqual(INTACT);
    expect(await snapshot(live)).toEqual(INTACT);
  });

  it("a product restored after it was picked keeps its row and its objects", async () => {
    const a = await operatorShop();
    const p = await addProduct(a, "P-restored", daysAgo(31));
    await admin.from("source_products").update({ trashed_at: null }).eq("id", p.id);
    const res = await purgeProductForever(db, storage, {
      workspaceId: p.workspaceId,
      productId: p.id,
      cutoffIso: trashCutoff(NOW),
      reason: "trash-purge",
    });
    expect(res.outcome).toBe("restored");
    expect(await snapshot(p)).toEqual(INTACT);
  });

  it("a product restored between the object and row deletes keeps its row", async () => {
    const a = await operatorShop();
    const p = await addProduct(a, "P-restored-late", daysAgo(31));
    const realDelete = storage.delete.bind(storage);
    vi.spyOn(storage, "delete").mockImplementation(async (key) => {
      await realDelete(key);
      await admin.from("source_products").update({ trashed_at: null }).eq("id", p.id);
    });
    const res = await purgeProductForever(db, storage, {
      workspaceId: p.workspaceId,
      productId: p.id,
      cutoffIso: trashCutoff(NOW),
      reason: "trash-purge",
    });
    expect(res.outcome).toBe("restored");
    expect(await snapshot(p)).toMatchObject({ row: 1, images: 1, scenes: 1 });
  });
});
