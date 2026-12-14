import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { createBaseJpeg } from "../helpers/synthetic-images";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";
import { ingestAliExpressProduct, ingestManualProduct } from "@/services/ingest-service";
import { generateScenesForProduct } from "@/services/scene-generation-service";
import { MemoryStorageService, setStorageServiceForTesting } from "@/services/storage-service";
import {
  QuotaGuardedStorageService,
  SupabaseStorageUsageStore,
} from "@/services/storage-quota-service";
import { StorageQuotaExceededError, type Db } from "@/services/errors";
import { toHttpError } from "@/lib/http-errors";

const QUOTA = 1_000;

describe("per-Workspace storage quota (local Supabase)", () => {
  const prevQuota = process.env.WORKSPACE_STORAGE_QUOTA_BYTES;
  let guarded: QuotaGuardedStorageService;

  beforeEach(() => {
    process.env.WORKSPACE_STORAGE_QUOTA_BYTES = String(QUOTA);
    guarded = new QuotaGuardedStorageService(
      new MemoryStorageService(),
      new SupabaseStorageUsageStore(adminClient() as unknown as Db)
    );
    setStorageServiceForTesting(guarded);
  });

  afterEach(() => {
    setStorageServiceForTesting(null);
    if (prevQuota === undefined) delete process.env.WORKSPACE_STORAGE_QUOTA_BYTES;
    else process.env.WORKSPACE_STORAGE_QUOTA_BYTES = prevQuota;
    vi.restoreAllMocks();
  });

  async function fullWorkspace() {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    await guarded.upload({
      key: `workspaces/${workspaceId}/products/00000000-0000-4000-8000-000000000000/raw/fill.jpg`,
      body: Buffer.alloc(QUOTA),
    });
    return { op, workspaceId };
  }

  it("refuses the next upload of a full Workspace with 507 STORAGE_FULL; another Workspace still uploads", async () => {
    const a = await fullWorkspace();
    const b = await createOperator();
    const { workspaceId: wsB } = await ensureWorkspace(b.client);

    const err = await guarded
      .upload({ key: `workspaces/${a.workspaceId}/products/x/raw/more.jpg`, body: Buffer.alloc(1) })
      .catch((e) => e);
    expect(err).toBeInstanceOf(StorageQuotaExceededError);
    const res = toHttpError(err);
    expect(res.status).toBe(507);
    const body = await res.json();
    expect(body.code).toBe("STORAGE_FULL");
    expect(body.trashUrl).toBe("/catalog?status=trashed");
    expect(body.usedBytes).toBe(QUOTA);

    await expect(
      guarded.upload({ key: `workspaces/${wsB}/products/x/raw/ok.jpg`, body: Buffer.alloc(100) })
    ).resolves.toBeTruthy();

    const { data: rows } = await adminClient()
      .from("workspace_storage_usage")
      .select("workspace_id, bytes_used, object_count")
      .in("workspace_id", [a.workspaceId, wsB]);
    const byWs = Object.fromEntries((rows ?? []).map((r) => [r.workspace_id, r]));
    expect(byWs[a.workspaceId]).toMatchObject({ bytes_used: QUOTA, object_count: 1 });
    expect(byWs[wsB]).toMatchObject({ bytes_used: 100, object_count: 1 });
  });

  it("subtracts on delete through the guard", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const key = `workspaces/${workspaceId}/products/x/raw/a.jpg`;
    await guarded.upload({ key, body: Buffer.alloc(300) });
    await guarded.delete(key);
    const { data } = await adminClient()
      .from("workspace_storage_usage")
      .select("bytes_used, object_count")
      .eq("workspace_id", workspaceId)
      .single();
    expect(data).toMatchObject({ bytes_used: 0, object_count: 0 });
  });

  it("ingestManualProduct for a full Workspace throws before inserting a product", async () => {
    const { op, workspaceId } = await fullWorkspace();
    const [shop] = await listShopProfiles(op.client, workspaceId);

    await expect(
      ingestManualProduct(op.client, {
        workspaceId,
        shopProfileId: shop!.id,
        title: "Should not exist",
        files: [{ filename: "a.jpg", buffer: await createBaseJpeg(), contentType: "image/jpeg" }],
      })
    ).rejects.toBeInstanceOf(StorageQuotaExceededError);

    const { count } = await adminClient()
      .from("source_products")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId);
    expect(count).toBe(0);
  });

  it("generateScenesForProduct for a full Workspace throws before reserving credits", async () => {
    const { op, workspaceId } = await fullWorkspace();
    const [shop] = await listShopProfiles(op.client, workspaceId);
    const { product } = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop!.id,
      sourceUrl: "https://www.aliexpress.us/item/1005009900001111.html",
      sourceProductId: "1005009900001111",
      title: "Quota test product",
      mainImages: ["https://ae01.alicdn.com/kf/Squota1.jpg"],
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(
      generateScenesForProduct(op.client, { workspaceId, productId: product.id, count: 1 })
    ).rejects.toBeInstanceOf(StorageQuotaExceededError);

    expect(fetchSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("alicdn"),
      expect.anything()
    );
    const { count } = await adminClient()
      .from("credit_reservations")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId);
    expect(count).toBe(0);
  });
});
