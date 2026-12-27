import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getBucketLimits, getWorkspaceQuotaBytes } from "@/lib/storage-limits";
import {
  StorageQuotaExceededError,
  ValidationError,
  type Db,
  type StorageQuotaReason,
} from "./errors";
import type {
  StorageCopyParams,
  StorageListItem,
  StorageService,
  StorageStat,
  StorageUploadParams,
  StorageUploadResult,
} from "./storage-service";

/** Per-scene size estimate for the pre-check before a paid cloud scene call. */
export const SCENE_BYTES_ESTIMATE = 2 * 1024 * 1024;

const WORKSPACE_KEY_RE =
  /^workspaces\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/.+/i;

/** The Workspace uuid a storage key belongs to; throws unless the key is `workspaces/<uuid>/…`. */
export function workspaceIdFromKey(key: string): string {
  const match = WORKSPACE_KEY_RE.exec(key);
  if (!match || key.split("/").includes("..")) {
    throw new ValidationError("Storage key must be inside a workspace");
  }
  return match[1]!.toLowerCase();
}

export interface StorageLimits {
  quotaBytes: number;
  bucketMaxBytes: number;
  bucketMaxObjects: number;
}

/** Read the env at call time, so a changed quota applies without a restart in tests. */
export function currentStorageLimits(): StorageLimits {
  const bucket = getBucketLimits();
  return {
    quotaBytes: getWorkspaceQuotaBytes(),
    bucketMaxBytes: bucket.maxBytes,
    bucketMaxObjects: bucket.maxObjects,
  };
}

export interface StorageUsage {
  bytes: number;
  objects: number;
}

export interface TryAddResult {
  allowed: boolean;
  reason: StorageQuotaReason | null;
  /** Workspace bytes after the add when allowed, before it when refused. */
  workspaceBytes: number;
  quotaBytes: number;
}

export interface StorageUsageStore {
  tryAdd(workspaceId: string, bytes: number, objects: number): Promise<TryAddResult>;
  subtract(workspaceId: string, bytes: number, objects: number): Promise<void>;
  get(workspaceId: string): Promise<StorageUsage>;
  quotaBytes(): number;
}

export interface WorkspaceUsageRow extends StorageUsage {
  workspaceId: string;
}

/** What the daily reconcile needs: read every counter, write absolute values. */
export interface StorageUsageReconcileStore {
  listUsage(): Promise<WorkspaceUsageRow[]>;
  /** Which of these Workspace ids still exist (a counter row needs its Workspace). */
  existingWorkspaceIds(ids: string[]): Promise<Set<string>>;
  /** Overwrite counters with absolute values and stamp `reconciled_at`. */
  setUsage(rows: WorkspaceUsageRow[]): Promise<void>;
}

const RECONCILE_PAGE = 500;
/** Ids go in the request URL, so keep each lookup well under URL length limits. */
const ID_LOOKUP_CHUNK = 100;

/**
 * Counter in Postgres (`workspace_storage_usage`). Uploads and deletes change it
 * only through service_role RPCs; the daily reconcile writes absolute values
 * with the same service_role client.
 */
export class SupabaseStorageUsageStore implements StorageUsageStore, StorageUsageReconcileStore {
  constructor(
    private readonly getDb: Db | (() => Db),
    private readonly limits: () => StorageLimits = currentStorageLimits
  ) {}

  private db(): Db {
    return typeof this.getDb === "function" ? this.getDb() : this.getDb;
  }

  quotaBytes(): number {
    return this.limits().quotaBytes;
  }

  async tryAdd(workspaceId: string, bytes: number, objects: number): Promise<TryAddResult> {
    const limits = this.limits();
    const { data, error } = await this.db().rpc("try_add_workspace_storage", {
      p_workspace_id: workspaceId,
      p_bytes: bytes,
      p_objects: objects,
      p_quota_bytes: limits.quotaBytes,
      p_bucket_max_bytes: limits.bucketMaxBytes,
      p_bucket_max_objects: limits.bucketMaxObjects,
    });
    if (error) throw new Error(`Storage quota check failed: ${error.message}`);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error("Storage quota check returned no row");
    const reason =
      row.reason === "workspace_quota" || row.reason === "bucket_ceiling" ? row.reason : null;
    return {
      allowed: row.allowed === true,
      reason: row.allowed === true ? null : (reason ?? "workspace_quota"),
      workspaceBytes: Number(row.workspace_bytes) || 0,
      quotaBytes: limits.quotaBytes,
    };
  }

  async subtract(workspaceId: string, bytes: number, objects: number): Promise<void> {
    const { error } = await this.db().rpc("subtract_workspace_storage", {
      p_workspace_id: workspaceId,
      p_bytes: bytes,
      p_objects: objects,
    });
    if (error) throw new Error(`Storage usage update failed: ${error.message}`);
  }

  async get(workspaceId: string): Promise<StorageUsage> {
    const { data, error } = await this.db()
      .from("workspace_storage_usage")
      .select("bytes_used, object_count")
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (error) throw new Error(`Storage usage read failed: ${error.message}`);
    return { bytes: Number(data?.bytes_used) || 0, objects: Number(data?.object_count) || 0 };
  }

  async listUsage(): Promise<WorkspaceUsageRow[]> {
    const rows: WorkspaceUsageRow[] = [];
    for (let from = 0; ; from += RECONCILE_PAGE) {
      const { data, error } = await this.db()
        .from("workspace_storage_usage")
        .select("workspace_id, bytes_used, object_count")
        .order("workspace_id")
        .range(from, from + RECONCILE_PAGE - 1);
      if (error) throw new Error(`Storage usage read failed: ${error.message}`);
      const page = (data ?? []) as Array<{
        workspace_id: string;
        bytes_used: number | string;
        object_count: number | string;
      }>;
      for (const r of page) {
        rows.push({
          workspaceId: r.workspace_id,
          bytes: Number(r.bytes_used) || 0,
          objects: Number(r.object_count) || 0,
        });
      }
      if (page.length < RECONCILE_PAGE) return rows;
    }
  }

  async existingWorkspaceIds(ids: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (let i = 0; i < ids.length; i += ID_LOOKUP_CHUNK) {
      const chunk = ids.slice(i, i + ID_LOOKUP_CHUNK);
      const { data, error } = await this.db().from("workspaces").select("id").in("id", chunk);
      if (error) throw new Error(`Workspace lookup failed: ${error.message}`);
      for (const r of (data ?? []) as Array<{ id: string }>) found.add(r.id);
    }
    return found;
  }

  async setUsage(rows: WorkspaceUsageRow[]): Promise<void> {
    const now = new Date().toISOString();
    for (let i = 0; i < rows.length; i += RECONCILE_PAGE) {
      const chunk = rows.slice(i, i + RECONCILE_PAGE).map((r) => ({
        workspace_id: r.workspaceId,
        bytes_used: r.bytes,
        object_count: r.objects,
        reconciled_at: now,
        updated_at: now,
      }));
      const { error } = await this.db()
        .from("workspace_storage_usage")
        .upsert(chunk, { onConflict: "workspace_id" });
      if (error) throw new Error(`Storage usage reconcile write failed: ${error.message}`);
    }
  }
}

/** In-memory counter with the same quota and bucket rules as the RPC (tests). */
export class MemoryStorageUsageStore implements StorageUsageStore, StorageUsageReconcileStore {
  private readonly usage = new Map<string, StorageUsage>();
  private readonly limits: () => StorageLimits;

  constructor(limits?: StorageLimits | (() => StorageLimits)) {
    this.limits =
      typeof limits === "function" ? limits : limits ? () => limits : currentStorageLimits;
  }

  quotaBytes(): number {
    return this.limits().quotaBytes;
  }

  async tryAdd(workspaceId: string, bytes: number, objects: number): Promise<TryAddResult> {
    const limits = this.limits();
    const current = this.usage.get(workspaceId) ?? { bytes: 0, objects: 0 };
    let totalBytes = 0;
    let totalObjects = 0;
    for (const u of this.usage.values()) {
      totalBytes += u.bytes;
      totalObjects += u.objects;
    }
    const refuse = (reason: StorageQuotaReason): TryAddResult => ({
      allowed: false,
      reason,
      workspaceBytes: current.bytes,
      quotaBytes: limits.quotaBytes,
    });
    if (current.bytes + bytes > limits.quotaBytes) return refuse("workspace_quota");
    if (
      totalBytes + bytes > limits.bucketMaxBytes ||
      totalObjects + objects > limits.bucketMaxObjects
    ) {
      return refuse("bucket_ceiling");
    }
    const next = { bytes: current.bytes + bytes, objects: current.objects + objects };
    this.usage.set(workspaceId, next);
    return { allowed: true, reason: null, workspaceBytes: next.bytes, quotaBytes: limits.quotaBytes };
  }

  async subtract(workspaceId: string, bytes: number, objects: number): Promise<void> {
    const current = this.usage.get(workspaceId) ?? { bytes: 0, objects: 0 };
    this.usage.set(workspaceId, {
      bytes: Math.max(0, current.bytes - bytes),
      objects: Math.max(0, current.objects - objects),
    });
  }

  async get(workspaceId: string): Promise<StorageUsage> {
    return { ...(this.usage.get(workspaceId) ?? { bytes: 0, objects: 0 }) };
  }

  async listUsage(): Promise<WorkspaceUsageRow[]> {
    return [...this.usage].map(([workspaceId, u]) => ({ workspaceId, ...u }));
  }

  async existingWorkspaceIds(ids: string[]): Promise<Set<string>> {
    return new Set(ids);
  }

  async setUsage(rows: WorkspaceUsageRow[]): Promise<void> {
    for (const r of rows) this.usage.set(r.workspaceId, { bytes: r.bytes, objects: r.objects });
  }
}

let storageUsageDb: Db | null = null;
let storageUsageDbOverride: Db | null = null;

export function setStorageUsageDbForTesting(db: Db | null): void {
  storageUsageDbOverride = db;
}

/** The counter RPCs are service_role only, so an Operator can never reset their own counter. */
export function getStorageUsageDb(): Db {
  if (storageUsageDbOverride) return storageUsageDbOverride;
  storageUsageDb ??= createServiceRoleClient();
  return storageUsageDb;
}

let storageUsageStoreOverride: (StorageUsageStore & StorageUsageReconcileStore) | null = null;

export function setStorageUsageStoreForTesting(
  store: (StorageUsageStore & StorageUsageReconcileStore) | null
): void {
  storageUsageStoreOverride = store;
}

/** The counter store maintenance code uses (service_role Postgres unless a test injects one). */
export function getStorageUsageStore(): StorageUsageStore & StorageUsageReconcileStore {
  return storageUsageStoreOverride ?? new SupabaseStorageUsageStore(getStorageUsageDb);
}

/**
 * Wraps the real storage with the per-Workspace quota. Every upload site goes
 * through it, so no route needs its own quota code. Callers have already
 * checked Workspace membership before building the key.
 */
export class QuotaGuardedStorageService implements StorageService {
  constructor(
    readonly inner: StorageService,
    private readonly store: StorageUsageStore
  ) {}

  async upload(params: StorageUploadParams): Promise<StorageUploadResult> {
    const workspaceId = workspaceIdFromKey(params.key);
    const bytes = params.body.byteLength;
    const res = await this.store.tryAdd(workspaceId, bytes, 1);
    if (!res.allowed) {
      throw new StorageQuotaExceededError(
        res.workspaceBytes,
        res.quotaBytes,
        res.reason ?? "workspace_quota"
      );
    }
    try {
      return await this.inner.upload(params);
    } catch (err) {
      await this.safeSubtract(workspaceId, bytes, 1);
      throw err;
    }
  }

  async copyObject(params: StorageCopyParams): Promise<StorageUploadResult> {
    const workspaceId = workspaceIdFromKey(params.destinationKey);
    const bytes =
      params.knownSizeBytes ?? (await this.inner.stat(params.sourceKey))?.size ?? 0;
    const res = await this.store.tryAdd(workspaceId, bytes, 1);
    if (!res.allowed) {
      throw new StorageQuotaExceededError(
        res.workspaceBytes,
        res.quotaBytes,
        res.reason ?? "workspace_quota"
      );
    }
    try {
      if (this.inner.copyObject) {
        return await this.inner.copyObject(params);
      }
      const body = await this.inner.download(params.sourceKey);
      return await this.inner.upload({
        key: params.destinationKey,
        body,
        contentType: params.contentType,
      });
    } catch (err) {
      await this.safeSubtract(workspaceId, bytes, 1);
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    let workspaceId: string | null = null;
    try {
      workspaceId = workspaceIdFromKey(key);
    } catch {
      // A key outside any Workspace was never counted: delete without subtracting.
    }
    const stat = workspaceId ? await this.inner.stat(key) : null;
    await this.inner.delete(key);
    if (workspaceId && stat) {
      await this.safeSubtract(workspaceId, stat.size, 1);
    }
  }

  download(key: string): Promise<Buffer> {
    return this.inner.download(key);
  }

  stat(key: string): Promise<StorageStat | null> {
    return this.inner.stat(key);
  }

  list(prefix: string): Promise<StorageListItem[]> {
    return this.inner.list(prefix);
  }

  getPublicUrl(key: string): string {
    return this.inner.getPublicUrl(key);
  }

  /** Read-only room check used before side effects (product insert, paid AI call). */
  async assertHasRoom(workspaceId: string, bytesEstimate: number): Promise<void> {
    const usage = await this.store.get(workspaceId);
    const quotaBytes = this.store.quotaBytes();
    if (usage.bytes + Math.max(0, bytesEstimate) > quotaBytes) {
      throw new StorageQuotaExceededError(usage.bytes, quotaBytes, "workspace_quota");
    }
  }

  private async safeSubtract(workspaceId: string, bytes: number, objects: number) {
    try {
      await this.store.subtract(workspaceId, bytes, objects);
    } catch (err) {
      // Drift is corrected by the daily reconcile; never fail the caller here.
      console.error(`[storage-quota] subtract failed ws=${workspaceId} bytes=${bytes}`, err);
    }
  }
}

/**
 * Throws `StorageQuotaExceededError` when `bytesEstimate` more bytes would pass
 * the Workspace quota. A no-op when `storage` is not quota-guarded (tests,
 * or no service_role key). The atomic RPC at upload time is still the real gate.
 */
export async function assertWorkspaceHasRoom(
  storage: StorageService,
  workspaceId: string,
  bytesEstimate: number
): Promise<void> {
  if (storage instanceof QuotaGuardedStorageService) {
    await storage.assertHasRoom(workspaceId, bytesEstimate);
  }
}

export interface StorageUsageChange {
  workspaceId: string;
  before: StorageUsage;
  after: StorageUsage;
}

export interface ReconcileResult {
  /** Workspaces with at least one object in the bucket. */
  workspaces: number;
  totalBytes: number;
  totalObjects: number;
  /** Bytes under keys that are not `workspaces/<uuid>/…`. */
  unattributedBytes: number;
  /** Bytes under `workspaces/<uuid>/` whose Workspace row no longer exists (no counter to write). */
  orphanedBytes: number;
  changed: StorageUsageChange[];
  dryRun: boolean;
}

/**
 * Fixes counter drift: lists the bucket once, sums bytes and objects per
 * `workspaces/<uuid>/`, and writes absolute values (0 for counters whose
 * Workspace has no objects left). Dry run returns the diff and writes nothing.
 * Uploads that land during the listing can leave a small drift; the next run fixes it.
 */
export async function reconcileStorageUsage(
  storage: StorageService,
  store: StorageUsageReconcileStore,
  options: { dryRun?: boolean } = {}
): Promise<ReconcileResult> {
  const dryRun = options.dryRun === true;
  const items = await storage.list("");

  const listed = new Map<string, StorageUsage>();
  let unattributedBytes = 0;
  let unattributedObjects = 0;
  for (const item of items) {
    const match = WORKSPACE_KEY_RE.exec(item.key);
    if (!match) {
      unattributedBytes += item.size;
      unattributedObjects += 1;
      continue;
    }
    const workspaceId = match[1]!.toLowerCase();
    const u = listed.get(workspaceId) ?? { bytes: 0, objects: 0 };
    u.bytes += item.size;
    u.objects += 1;
    listed.set(workspaceId, u);
  }

  const existing = await store.existingWorkspaceIds([...listed.keys()]);
  let orphanedBytes = 0;
  for (const [workspaceId, u] of listed) {
    if (!existing.has(workspaceId)) {
      orphanedBytes += u.bytes;
      listed.delete(workspaceId);
    }
  }

  const before = new Map(
    (await store.listUsage()).map((r) => [r.workspaceId, { bytes: r.bytes, objects: r.objects }])
  );
  const zero: StorageUsage = { bytes: 0, objects: 0 };
  const rows: WorkspaceUsageRow[] = [];
  for (const workspaceId of new Set([...listed.keys(), ...before.keys()])) {
    rows.push({ workspaceId, ...(listed.get(workspaceId) ?? zero) });
  }
  const changed: StorageUsageChange[] = rows
    .map((r) => ({
      workspaceId: r.workspaceId,
      before: before.get(r.workspaceId) ?? zero,
      after: { bytes: r.bytes, objects: r.objects },
    }))
    .filter((c) => c.before.bytes !== c.after.bytes || c.before.objects !== c.after.objects);

  if (!dryRun && rows.length > 0) {
    await store.setUsage(rows);
  }

  let totalBytes = 0;
  let totalObjects = 0;
  for (const u of listed.values()) {
    totalBytes += u.bytes;
    totalObjects += u.objects;
  }

  if (unattributedObjects > 0 || orphanedBytes > 0) {
    console.warn(
      `[storage-reconcile] unattributed objects=${unattributedObjects} bytes=${unattributedBytes} orphanedWorkspaceBytes=${orphanedBytes}`
    );
  }
  console.log(
    `[storage-reconcile] workspaces=${listed.size} bytes=${totalBytes} objects=${totalObjects} unattributed=${unattributedBytes} changed=${changed.length} dryRun=${dryRun}`
  );

  return {
    workspaces: listed.size,
    totalBytes,
    totalObjects,
    unattributedBytes,
    orphanedBytes,
    changed,
    dryRun,
  };
}
