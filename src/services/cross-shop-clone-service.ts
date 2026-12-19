import type { Db } from "./errors";
import { NotFoundError, UnsupportedImageSourceError, ValidationError } from "./errors";
import type { Database, Json } from "@/lib/database.types";
import type { ProductImageRecord, SourceProductRecord } from "./ingest-service";
import { getStorageService, type StorageService } from "./storage-service";
import { assertWorkspaceHasRoom } from "./storage-quota-service";
import { isKeyInProductPrefix } from "./storage-delete";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import { runPool } from "@/lib/run-pool";

const ID_LOOKUP_CHUNK = 100;
const IMAGE_COPY_CONCURRENCY = 8;

export interface CloneProductsToShopParams {
  workspaceId: string;
  sourceProductIds: string[];
  targetShopProfileId: string;
  storage?: StorageService;
}

export interface CopiedProductResult {
  sourceProductId: string;
  targetProductId: string;
  title: string;
  itemNumber: number;
  itemNumberFormatted: string;
  productGroupId: string;
}

export interface SkippedProductResult {
  sourceProductId: string;
  title: string;
  targetProductId: string;
  reason: "already_exists" | "in_trash";
  inTrash: boolean;
  targetStatus: string;
}

export interface CloneProductsToShopResult {
  targetShopProfileId: string;
  targetShopName: string;
  copied: CopiedProductResult[];
  skipped: SkippedProductResult[];
  copiedCount: number;
  skippedCount: number;
  skippedInTrashCount: number;
}

interface TargetMatchRow {
  id: string;
  product_group_id: string | null;
  source_key: string;
  status: string;
  trashed_at: string | null;
}

function chunkArray<T>(items: readonly T[], size = ID_LOOKUP_CHUNK): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function inferImageContentType(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  return "application/octet-stream";
}

function r2Basename(r2Key: string): string {
  const raw = r2Key.split("/").pop() || "image.jpg";
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_") || "image.jpg";
}

/**
 * Clones one or more non-trashed Source Products into another Shop Profile in
 * the same Workspace, preserving raw supplier metadata, images (duplicating R2
 * objects under the clone's own prefix), and remapped reference/sizing image IDs.
 */
export async function cloneProductsToShop(
  db: Db,
  params: CloneProductsToShopParams
): Promise<CloneProductsToShopResult> {
  const { workspaceId, targetShopProfileId } = params;
  const uniqueIds = Array.from(
    new Set(params.sourceProductIds.map((id) => id.trim()).filter(Boolean))
  );

  if (uniqueIds.length === 0) {
    throw new ValidationError("Select at least 1 product to copy");
  }

  const { data: targetShop, error: shopErr } = await db
    .from("shop_profiles")
    .select("id, shop_name")
    .eq("workspace_id", workspaceId)
    .eq("id", targetShopProfileId)
    .maybeSingle();

  if (shopErr) {
    throw new Error(`Failed to load target shop profile: ${shopErr.message}`);
  }
  if (!targetShop) {
    throw new NotFoundError("Target shop profile");
  }

  const sourceById = new Map<string, SourceProductRecord>();
  for (const chunk of chunkArray(uniqueIds)) {
    const { data, error } = await db
      .from("source_products")
      .select("*")
      .eq("workspace_id", workspaceId)
      .in("id", chunk)
      .is("trashed_at", null);

    if (error) {
      throw new Error(`Failed to load source products: ${error.message}`);
    }
    for (const row of (data ?? []) as SourceProductRecord[]) {
      sourceById.set(row.id, row);
    }
  }

  if (sourceById.size !== uniqueIds.length) {
    throw new NotFoundError("Source product");
  }

  const sources = uniqueIds.map((id) => sourceById.get(id)!);
  if (sources.some((src) => src.shop_profile_id === targetShopProfileId)) {
    throw new ValidationError("Target shop must be different from the source shop");
  }

  // Duplicate check in target shop (including trashed rows) using safe .in() queries.
  const groupIds = Array.from(
    new Set(sources.map((s) => s.product_group_id).filter((g): g is string => Boolean(g)))
  );
  const nonManualKeys = Array.from(
    new Set(sources.map((s) => s.source_key).filter((k) => Boolean(k) && !k.startsWith("manual:")))
  );

  const targetByGroupId = new Map<string, TargetMatchRow>();
  const targetBySourceKey = new Map<string, TargetMatchRow>();

  for (const chunk of chunkArray(groupIds)) {
    const { data, error } = await db
      .from("source_products")
      .select("id, product_group_id, source_key, status, trashed_at")
      .eq("workspace_id", workspaceId)
      .eq("shop_profile_id", targetShopProfileId)
      .in("product_group_id", chunk);

    if (error) {
      throw new Error(`Failed to check target shop duplicates: ${error.message}`);
    }
    for (const row of (data ?? []) as TargetMatchRow[]) {
      if (row.product_group_id) targetByGroupId.set(row.product_group_id, row);
    }
  }

  for (const chunk of chunkArray(nonManualKeys)) {
    const { data, error } = await db
      .from("source_products")
      .select("id, product_group_id, source_key, status, trashed_at")
      .eq("workspace_id", workspaceId)
      .eq("shop_profile_id", targetShopProfileId)
      .in("source_key", chunk);

    if (error) {
      throw new Error(`Failed to check target shop duplicates: ${error.message}`);
    }
    for (const row of (data ?? []) as TargetMatchRow[]) {
      if (row.source_key) targetBySourceKey.set(row.source_key, row);
    }
  }

  const toCopy: SourceProductRecord[] = [];
  const skipped: SkippedProductResult[] = [];

  for (const src of sources) {
    const existing =
      (src.product_group_id ? targetByGroupId.get(src.product_group_id) : undefined) ??
      (!src.source_key.startsWith("manual:") ? targetBySourceKey.get(src.source_key) : undefined);

    if (existing) {
      const inTrash = existing.trashed_at !== null;
      skipped.push({
        sourceProductId: src.id,
        title: src.title,
        targetProductId: existing.id,
        reason: inTrash ? "in_trash" : "already_exists",
        inTrash,
        targetStatus: existing.status,
      });
    } else {
      toCopy.push(src);
    }
  }

  const copied: CopiedProductResult[] = [];

  if (toCopy.length > 0) {
    const storage = params.storage ?? getStorageService();
    const imagesByProductId = new Map<string, ProductImageRecord[]>();

    for (const chunk of chunkArray(toCopy.map((p) => p.id))) {
      const { data, error } = await db
        .from("product_images")
        .select("*")
        .eq("workspace_id", workspaceId)
        .in("product_id", chunk)
        .order("sort_index", { ascending: true });

      if (error) {
        throw new Error(`Failed to load product images: ${error.message}`);
      }
      for (const img of (data ?? []) as ProductImageRecord[]) {
        const list = imagesByProductId.get(img.product_id) ?? [];
        list.push(img);
        imagesByProductId.set(img.product_id, list);
      }
    }

    // Pre-flight R2 quota check across the entire toCopy batch before any writes.
    const r2ToStat: Array<{ productId: string; key: string }> = [];
    for (const src of toCopy) {
      const imgs = imagesByProductId.get(src.id) ?? [];
      imgs.sort((a, b) => a.sort_index - b.sort_index);
      for (const img of imgs) {
        if (img.storage_kind === "r2" && img.r2_key) {
          if (!isKeyInProductPrefix(img.r2_key, workspaceId, src.id)) {
            throw new UnsupportedImageSourceError("Storage key is outside this product");
          }
          r2ToStat.push({ productId: src.id, key: img.r2_key });
        }
      }
    }

    const sizeByKey = new Map<string, number>();
    let totalR2Bytes = 0;
    if (r2ToStat.length > 0) {
      const statResults = await runPool(r2ToStat, IMAGE_COPY_CONCURRENCY, async (entry) => {
        const stat = await storage.stat(entry.key);
        return { key: entry.key, size: stat?.size ?? 0 };
      });
      for (const res of statResults) {
        if (res.status === "rejected") throw res.reason;
        sizeByKey.set(res.value.key, res.value.size);
        totalR2Bytes += res.value.size;
      }
    }

    if (totalR2Bytes > 0) {
      await assertWorkspaceHasRoom(storage, workspaceId, totalR2Bytes);
    }

    for (const src of toCopy) {
      const groupId = src.product_group_id ?? crypto.randomUUID();
      if (!src.product_group_id) {
        const { error: groupErr } = await db
          .from("source_products")
          .update({ product_group_id: groupId })
          .eq("workspace_id", workspaceId)
          .eq("id", src.id);

        if (groupErr) {
          throw new Error(`Failed to assign product group: ${groupErr.message}`);
        }
      }

      const nextItemRpc = await db.rpc("next_item_number", {
        p_shop_profile_id: targetShopProfileId,
      });
      if (nextItemRpc.error || nextItemRpc.data == null) {
        throw new Error(
          `Failed to assign next item number: ${nextItemRpc.error?.message ?? "no value"}`
        );
      }
      const itemNumber = nextItemRpc.data as number;

      const targetSourceKey = src.source_key.startsWith("manual:")
        ? `manual:${crypto.randomUUID()}`
        : src.source_key;

      const { data: insertedProduct, error: insertErr } = await db
        .from("source_products")
        .insert({
          workspace_id: workspaceId,
          shop_profile_id: targetShopProfileId,
          item_number: itemNumber,
          source_key: targetSourceKey,
          source_url: src.source_url,
          source_product_id: src.source_product_id,
          source_domain: src.source_domain,
          title: src.title,
          supplier_price: src.supplier_price,
          quotation_price: src.quotation_price,
          custom_listing_price: null,
          specs: (src.specs ?? {}) as NonNullable<Json>,
          description_text: src.description_text ?? "",
          notes: src.notes ?? "",
          status: "draft",
          edited_photos_ready: false,
          last_synced_at: null,
          trashed_at: null,
          reference_image_id: null,
          sizing_image_ids: [],
          product_group_id: groupId,
          cloned_from_product_id: src.id,
        })
        .select()
        .single();

      if (insertErr || !insertedProduct) {
        throw new Error(`Failed to clone product: ${insertErr?.message ?? "insert failed"}`);
      }

      const newProduct = insertedProduct as SourceProductRecord;
      const srcImages = imagesByProductId.get(src.id) ?? [];
      const uploadedKeys: string[] = [];

      try {
        if (srcImages.length > 0) {
          const r2Entries = srcImages
            .map((img, idx) => ({ img, idx }))
            .filter(
              (e): e is { img: ProductImageRecord & { r2_key: string }; idx: number } =>
                e.img.storage_kind === "r2" && Boolean(e.img.r2_key)
            );

          for (const { img } of r2Entries) {
            if (!isKeyInProductPrefix(img.r2_key, workspaceId, src.id)) {
              throw new UnsupportedImageSourceError("Storage key is outside this product");
            }
          }

          const copiedKeyByIdx = new Map<number, string>();
          if (r2Entries.length > 0) {
            const copyResults = await runPool(
              r2Entries,
              IMAGE_COPY_CONCURRENCY,
              async ({ img, idx }) => {
                const basename = r2Basename(img.r2_key);
                const newKey = `workspaces/${workspaceId}/products/${newProduct.id}/raw/${img.sort_index}_${basename}`;
                const contentType = inferImageContentType(basename);
                if (storage.copyObject) {
                  await storage.copyObject({
                    sourceKey: img.r2_key,
                    destinationKey: newKey,
                    contentType,
                    knownSizeBytes: sizeByKey.get(img.r2_key),
                  });
                } else {
                  const body = await storage.download(img.r2_key);
                  await storage.upload({ key: newKey, body, contentType });
                }
                uploadedKeys.push(newKey);
                return { idx, newKey };
              }
            );
            for (const res of copyResults) {
              if (res.status === "rejected") throw res.reason;
              copiedKeyByIdx.set(res.value.idx, res.value.newKey);
            }
          }

          const imageRows: Array<
            Database["public"]["Tables"]["product_images"]["Insert"]
          > = srcImages.map((img, idx) => {
            const copiedKey = copiedKeyByIdx.get(idx);
            if (copiedKey) {
              return {
                product_id: newProduct.id,
                workspace_id: workspaceId,
                role: img.role,
                sort_index: img.sort_index,
                storage_kind: "r2",
                remote_url: null,
                r2_key: copiedKey,
                variation_name: img.variation_name ?? null,
              };
            }
            return {
              product_id: newProduct.id,
              workspace_id: workspaceId,
              role: img.role,
              sort_index: img.sort_index,
              storage_kind: img.storage_kind,
              remote_url: img.remote_url ?? null,
              r2_key: null,
              variation_name: img.variation_name ?? null,
            };
          });

          const { data: insertedImages, error: imgInsertErr } = await db
            .from("product_images")
            .insert(imageRows)
            .select("id");

          if (imgInsertErr || !insertedImages) {
            throw new Error(
              `Failed to copy product images: ${imgInsertErr?.message ?? "insert failed"}`
            );
          }

          const idMap = new Map<string, string>();
          for (let i = 0; i < srcImages.length; i++) {
            const newImg = insertedImages[i];
            if (newImg) {
              idMap.set(srcImages[i].id, newImg.id);
            }
          }

          const remappedRefId = src.reference_image_id
            ? (idMap.get(src.reference_image_id) ?? null)
            : null;
          const srcSizingIds = Array.isArray(src.sizing_image_ids) ? src.sizing_image_ids : [];
          const remappedSizingIds = srcSizingIds
            .map((oldId) => idMap.get(oldId))
            .filter((id): id is string => Boolean(id));

          if (remappedRefId !== null || remappedSizingIds.length > 0) {
            const patch: Database["public"]["Tables"]["source_products"]["Update"] = {};
            if (remappedRefId !== null) patch.reference_image_id = remappedRefId;
            if (remappedSizingIds.length > 0) patch.sizing_image_ids = remappedSizingIds;

            const { error: patchErr } = await db
              .from("source_products")
              .update(patch)
              .eq("workspace_id", workspaceId)
              .eq("id", newProduct.id);

            if (patchErr) {
              throw new Error(`Failed to remap product image references: ${patchErr.message}`);
            }
          }
        }
      } catch (err) {
        for (const key of uploadedKeys) {
          try {
            await storage.delete(key);
          } catch {
            // Best-effort cleanup before rethrowing
          }
        }
        try {
          await db
            .from("source_products")
            .delete()
            .eq("workspace_id", workspaceId)
            .eq("id", newProduct.id);
        } catch {
          // Best-effort cleanup before rethrowing
        }
        throw err;
      }

      copied.push({
        sourceProductId: src.id,
        targetProductId: newProduct.id,
        title: newProduct.title,
        itemNumber,
        itemNumberFormatted: formatItemNumber(itemNumber),
        productGroupId: groupId,
      });
    }
  }

  return {
    targetShopProfileId,
    targetShopName: targetShop.shop_name,
    copied,
    skipped,
    copiedCount: copied.length,
    skippedCount: skipped.length,
    skippedInTrashCount: skipped.filter((s) => s.inTrash).length,
  };
}
