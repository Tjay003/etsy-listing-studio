import { ValidationError } from "./errors";
import type { StorageService } from "./storage-service";

/**
 * The one place that permanently deletes stored objects. Every delete is
 * scoped to a single product prefix (`workspaces/<ws>/products/<pid>/`), so a
 * bad key can never reach another product or another Workspace. No code path
 * deletes a whole Workspace prefix.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StorageDeleteReason = "reset" | "trash-purge" | "delete-forever" | "variant";

export interface DeleteProductObjectsParams {
  workspaceId: string;
  productId: string;
  /**
   * Keys to delete. Each is re-checked against the product prefix. Omit to
   * list the whole product prefix (picks up orphans too); every listed key is
   * re-checked the same way.
   */
  keys?: string[];
  reason: StorageDeleteReason;
  dryRun?: boolean;
}

export interface DeleteProductObjectsResult {
  /** Keys deleted (or, in dry run, keys that would be deleted). */
  deleted: number;
  /** Bytes of the `deleted` keys. Only known when the prefix was listed (no `keys`). */
  bytes?: number;
  skipped: number;
  failed: number;
  dryRun: boolean;
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/** `workspaces/<ws>/products/<pid>/`, with the trailing slash so `p-1` never matches `p-10`. */
export function productPrefix(workspaceId: string, productId: string): string {
  if (!isUuid(workspaceId) || !isUuid(productId)) {
    throw new ValidationError("Storage delete needs a valid workspace and product id");
  }
  return `workspaces/${workspaceId}/products/${productId}/`;
}

export function isKeyInProductPrefix(
  key: string,
  workspaceId: string,
  productId: string
): boolean {
  const prefix = productPrefix(workspaceId, productId);
  if (typeof key !== "string" || !key.startsWith(prefix)) return false;
  if (key.includes("\\")) return false;
  const rest = key.slice(prefix.length);
  if (!rest) return false;
  return !rest.split("/").some((segment) => segment === ".." || segment === ".");
}

export function isStorageDeleteDryRun(): boolean {
  return process.env.STORAGE_DELETE_DRY_RUN === "true";
}

export async function deleteProductObjects(
  storage: StorageService,
  params: DeleteProductObjectsParams
): Promise<DeleteProductObjectsResult> {
  const { workspaceId, productId, reason } = params;
  // Throws before anything is deleted when either id is not a UUID.
  const prefix = productPrefix(workspaceId, productId);
  const dryRun = params.dryRun === true || isStorageDeleteDryRun();

  const listed = params.keys ? null : await storage.list(prefix);
  const sizes = new Map(listed?.map((item) => [item.key, item.size]));
  const candidates = params.keys ?? [...sizes.keys()];
  const inPrefix: string[] = [];
  let skipped = 0;
  for (const key of candidates) {
    if (isKeyInProductPrefix(key, workspaceId, productId)) {
      inPrefix.push(key);
    } else {
      skipped += 1;
      console.warn(
        `[storage-delete] skipped key outside product prefix ws=${workspaceId} product=${productId} key=${JSON.stringify(key)}`
      );
    }
  }

  let deleted = 0;
  let bytes = 0;
  let failed = 0;
  for (const key of inPrefix) {
    if (dryRun) {
      deleted += 1;
      bytes += sizes.get(key) ?? 0;
      continue;
    }
    try {
      await storage.delete(key);
      deleted += 1;
      bytes += sizes.get(key) ?? 0;
    } catch (err) {
      failed += 1;
      console.error(
        `[storage-delete] failed ws=${workspaceId} product=${productId} key=${JSON.stringify(key)}`,
        err
      );
    }
  }

  console.log(
    `[storage-delete] ws=${workspaceId} product=${productId} keys=${deleted}${listed ? ` bytes=${bytes}` : ""} skipped=${skipped} failed=${failed} dryRun=${dryRun} reason=${reason}`
  );

  return { deleted, ...(listed ? { bytes } : {}), skipped, failed, dryRun };
}
