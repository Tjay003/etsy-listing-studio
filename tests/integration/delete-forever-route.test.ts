import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { adminClient, createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { MemoryStorageService, setStorageServiceForTesting } from "@/services/storage-service";
import { DELETE } from "@/app/api/workspaces/[workspaceId]/products/[productId]/route";

describe("DELETE /products/[productId] (delete forever, local Supabase)", () => {
  const admin = adminClient();
  let storage: MemoryStorageService;
  let deleteSpy: MockInstance<(key: string) => Promise<void>>;
  let logSpy: MockInstance<typeof console.log>;

  beforeEach(() => {
    storage = new MemoryStorageService();
    deleteSpy = vi.spyOn(storage, "delete");
    setStorageServiceForTesting(storage);
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    setStorageServiceForTesting(null);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function fixture() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const shop = await createShopProfile(op.client, workspaceId, { shop_name: "Delete Forever Shop" });
    const { data } = await op.client.auth.getSession();
    return { op, workspaceId, shopId: shop.id, token: data.session!.access_token };
  }

  async function addProduct(f: Awaited<ReturnType<typeof fixture>>, title: string, trashed: boolean) {
    const { product } = await ingestAliExpressProduct(f.op.client, {
      workspaceId: f.workspaceId,
      shopProfileId: f.shopId,
      sourceProductId: title,
      title,
      mainImages: [`https://ae01.alicdn.com/kf/${encodeURIComponent(title)}.jpg`],
    });
    if (trashed) {
      await admin.from("source_products").update({ trashed_at: new Date().toISOString() }).eq("id", product.id);
    }
    const key = `workspaces/${f.workspaceId}/products/${product.id}/raw/0_a.jpg`;
    await storage.upload({ key, body: Buffer.alloc(10) });
    return { id: product.id, key };
  }

  const call = (token: string | null, workspaceId: string, productId: string) =>
    DELETE(
      new Request(`http://localhost/api/workspaces/${workspaceId}/products/${productId}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }),
      { params: Promise.resolve({ workspaceId, productId }) }
    );

  async function rowExists(id: string) {
    const { data } = await admin.from("source_products").select("id").eq("id", id).maybeSingle();
    return Boolean(data);
  }

  it("deletes a trashed product's row and objects, and no other product's", async () => {
    const a = await fixture();
    const p1 = await addProduct(a, "one", true);
    const p2 = await addProduct(a, "two", true);
    const lookalike = `workspaces/${a.workspaceId}/products/${p1.id}0/raw/0_a.jpg`;
    await storage.upload({ key: lookalike, body: Buffer.alloc(10) });

    const res = await call(a.token, a.workspaceId, p1.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, objectsDeleted: 1, bytesDeleted: 10 });
    expect(deleteSpy.mock.calls.map((c) => c[0])).toEqual([p1.key]);
    expect(await rowExists(p1.id)).toBe(false);
    expect(await rowExists(p2.id)).toBe(true);
    expect(await storage.stat(p2.key)).not.toBeNull();
    expect(await storage.stat(lookalike)).not.toBeNull();

    expect((await call(a.token, a.workspaceId, p1.id)).status).toBe(404);
  });

  it("refuses a product that is not in Trash", async () => {
    const a = await fixture();
    const p = await addProduct(a, "live", false);
    const res = await call(a.token, a.workspaceId, p.id);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Move the product to Trash before deleting it forever");
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(await rowExists(p.id)).toBe(true);
  });

  it("refuses another Workspace's product, a bad id and a signed-out caller", async () => {
    const a = await fixture();
    const b = await fixture();
    const p = await addProduct(a, "mine", true);
    expect((await call(b.token, a.workspaceId, p.id)).status).toBe(403);
    expect((await call(b.token, b.workspaceId, p.id)).status).toBe(404);
    expect((await call(a.token, a.workspaceId, "..")).status).toBe(404);
    expect((await call("not-a-token", a.workspaceId, p.id)).status).toBe(401);
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(await rowExists(p.id)).toBe(true);
  });

  it("keeps the product in Trash when a photo cannot be deleted", async () => {
    const a = await fixture();
    const p = await addProduct(a, "stuck", true);
    deleteSpy.mockRejectedValueOnce(new Error("R2 down"));
    const res = await call(a.token, a.workspaceId, p.id);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/still in Trash/);
    expect(await rowExists(p.id)).toBe(true);
  });

  it("STORAGE_DELETE_DRY_RUN=true deletes nothing, says so, and logs", async () => {
    vi.stubEnv("STORAGE_DELETE_DRY_RUN", "true");
    const a = await fixture();
    const p = await addProduct(a, "dry", true);
    const res = await call(a.token, a.workspaceId, p.id);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Nothing was deleted/);
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(await rowExists(p.id)).toBe(true);
    const line = logSpy.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[storage-delete]"));
    expect(line).toContain("dryRun=true reason=delete-forever");
  });
});
