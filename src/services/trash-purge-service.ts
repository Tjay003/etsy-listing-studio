import { trashCutoff } from "@/lib/trash-retention";
import type { Db } from "./errors";
import { deleteProductObjects, isStorageDeleteDryRun, productPrefix } from "./storage-delete";
import type { StorageService } from "./storage-service";

/**
 * - `purged`: objects and row are gone.
 * - `restored`: the product is not (or no longer) in Trash past the cutoff; its row is kept.
 * - `failed`: an object could not be deleted; the row is kept so a retry can finish.
 * - `dry-run`: nothing was deleted.
 */
export type PurgeOutcome = "purged" | "restored" | "failed" | "dry-run";

export interface PurgeProductParams {
  workspaceId: string;
  productId: string;
  /** Only purge when trashed before this time. Null: any product that is in Trash. */
  cutoffIso: string | null;
  reason: "trash-purge" | "delete-forever";
  dryRun?: boolean;
}

export interface PurgeProductResult {
  outcome: PurgeOutcome;
  /** In dry run, what would be deleted. */
  objectsDeleted: number;
  bytesDeleted: number;
  rowDeleted: boolean;
}

/**
 * Permanently deletes one trashed product: every object under its prefix
 * (orphans included), then the row, which cascades to its images, scenes, jobs,
 * drafts and prompt packs. `serviceDb` bypasses RLS, so callers must have checked
 * that the caller may delete this product.
 */
export async function purgeProductForever(
  serviceDb: Db,
  storage: StorageService,
  params: PurgeProductParams
): Promise<PurgeProductResult> {
  const { workspaceId, productId, cutoffIso, reason } = params;
  productPrefix(workspaceId, productId); // throws unless both ids are UUIDs

  // Checked right before the objects go, because a run can reach this product
  // minutes after picking it.
  let check = serviceDb
    .from("source_products")
    .select("id, workspace_id")
    .eq("id", productId)
    .eq("workspace_id", workspaceId)
    .not("trashed_at", "is", null);
  if (cutoffIso) check = check.lt("trashed_at", cutoffIso);
  const { data: row, error: checkErr } = await check.maybeSingle();
  if (checkErr) throw new Error(`Trash check failed: ${checkErr.message}`);

  const restored = (objectsDeleted: number, bytesDeleted: number): PurgeProductResult => {
    console.log(
      `[trash-purge] restored-during-purge ws=${workspaceId} product=${productId} objectsDeleted=${objectsDeleted}`
    );
    return { outcome: "restored", objectsDeleted, bytesDeleted, rowDeleted: false };
  };
  if (!row) return restored(0, 0);

  // The stored ids, not the caller's: Postgres matches uuids in any letter case, storage keys don't.
  const objects = await deleteProductObjects(storage, {
    workspaceId: row.workspace_id,
    productId: row.id,
    reason,
    dryRun: params.dryRun,
  });
  const counts = { objectsDeleted: objects.deleted, bytesDeleted: objects.bytes ?? 0 };
  // `objects.dryRun` is also true when STORAGE_DELETE_DRY_RUN is set.
  if (objects.dryRun) return { outcome: "dry-run", ...counts, rowDeleted: false };
  if (objects.failed > 0) return { outcome: "failed", ...counts, rowDeleted: false };

  let del = serviceDb
    .from("source_products")
    .delete({ count: "exact" })
    .eq("id", row.id)
    .eq("workspace_id", row.workspace_id)
    .not("trashed_at", "is", null);
  if (cutoffIso) del = del.lt("trashed_at", cutoffIso);
  const { count, error } = await del;
  if (error) throw new Error(`Product delete failed: ${error.message}`);
  if (!count) return restored(counts.objectsDeleted, counts.bytesDeleted);
  return { outcome: "purged", ...counts, rowDeleted: true };
}

/** Leaves the rest of the route's 300 s for the usage reconcile. */
const DEFAULT_TIME_BUDGET_MS = 200_000;

export interface TrashPurgeResult {
  candidates: number;
  purged: number;
  failed: number;
  restored: number;
  bytes: number;
  dryRun: boolean;
  products: Array<{
    workspaceId: string;
    productId: string;
    trashedAt: string | null;
    outcome: PurgeOutcome;
    objects: number;
    bytes: number;
  }>;
}

/**
 * Deletes products that have been in Trash past the retention period, oldest
 * first. One failing product never stops the others; whatever is left over
 * (failed, past `limit` or out of time) is picked up by the next run.
 */
export async function purgeExpiredTrash(
  serviceDb: Db,
  storage: StorageService,
  options: { now?: Date; limit?: number; dryRun?: boolean; timeBudgetMs?: number } = {}
): Promise<TrashPurgeResult> {
  const { limit = 100, timeBudgetMs = DEFAULT_TIME_BUDGET_MS } = options;
  const dryRun = options.dryRun === true || isStorageDeleteDryRun();
  const cutoffIso = trashCutoff(options.now);
  const startedAt = Date.now();

  const { data, error } = await serviceDb
    .from("source_products")
    .select("id, workspace_id, trashed_at")
    .lt("trashed_at", cutoffIso)
    .order("trashed_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`Trash lookup failed: ${error.message}`);
  const candidates = data ?? [];

  const products: TrashPurgeResult["products"] = [];
  for (const row of candidates) {
    if (Date.now() - startedAt >= timeBudgetMs) break;
    const base = { workspaceId: row.workspace_id, productId: row.id, trashedAt: row.trashed_at };
    try {
      const res = await purgeProductForever(serviceDb, storage, {
        workspaceId: row.workspace_id,
        productId: row.id,
        cutoffIso,
        reason: "trash-purge",
        dryRun,
      });
      products.push({ ...base, outcome: res.outcome, objects: res.objectsDeleted, bytes: res.bytesDeleted });
    } catch (err) {
      console.error(`[trash-purge] failed ws=${row.workspace_id} product=${row.id}`, err);
      products.push({ ...base, outcome: "failed", objects: 0, bytes: 0 });
    }
  }

  const count = (outcome: PurgeOutcome) => products.filter((p) => p.outcome === outcome).length;
  const result: TrashPurgeResult = {
    candidates: candidates.length,
    purged: count("purged"),
    failed: count("failed"),
    restored: count("restored"),
    bytes: products.reduce((sum, p) => sum + p.bytes, 0),
    dryRun,
    products,
  };
  console.log(
    `[trash-purge] candidates=${result.candidates} purged=${result.purged} failed=${result.failed} restored=${result.restored} bytes=${result.bytes} dryRun=${dryRun}`
  );
  return result;
}
