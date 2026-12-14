/**
 * Storage quota and bucket ceiling, read from env with the same defaults as
 * `S3StorageService` (8 GB / 25,000 objects) and the spec (2 GB per Workspace).
 */
export const DEFAULT_WORKSPACE_QUOTA_BYTES = 2 * 1024 ** 3;
export const DEFAULT_BUCKET_MAX_BYTES = 8 * 1024 ** 3;
export const DEFAULT_BUCKET_MAX_OBJECTS = 25_000;

function positiveEnvNumber(name: string): number | null {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function getWorkspaceQuotaBytes(): number {
  return positiveEnvNumber("WORKSPACE_STORAGE_QUOTA_BYTES") ?? DEFAULT_WORKSPACE_QUOTA_BYTES;
}

export function getBucketLimits(): { maxBytes: number; maxObjects: number } {
  return {
    maxBytes: positiveEnvNumber("R2_FREE_TIER_MAX_BYTES") ?? DEFAULT_BUCKET_MAX_BYTES,
    maxObjects: positiveEnvNumber("R2_FREE_TIER_MAX_OBJECTS") ?? DEFAULT_BUCKET_MAX_OBJECTS,
  };
}
