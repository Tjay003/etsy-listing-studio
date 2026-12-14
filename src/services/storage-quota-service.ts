import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getBucketLimits, getWorkspaceQuotaBytes } from "@/lib/storage-limits";
import {
  StorageQuotaExceededError,
  ValidationError,
  type Db,
  type StorageQuotaReason,
} from "./errors";
import type {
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

/** Counter in Postgres (`workspace_storage_usage`), changed only through service_role RPCs. */
export class SupabaseStorageUsageStore implements StorageUsageStore {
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
}

/** In-memory counter with the same quota and bucket rules as the RPC (tests). */
export class MemoryStorageUsageStore implements StorageUsageStore {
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
