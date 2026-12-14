/** "GB" in the UI means 1024^3 bytes (same convention as the 8 GB bucket ceiling). */
export const BYTES_PER_GB = 1024 ** 3;

/** Bytes as GB with one decimal, e.g. `1.5 GB`, `0.3 GB`. One unit everywhere. */
export function formatStorage(bytes: number): string {
  return `${(Math.max(0, bytes) / BYTES_PER_GB).toFixed(1)} GB`;
}

/** Bare GB number for "used / limit" pairs, dropping a trailing `.0` (`2`, `1.5`). */
export function formatGb(bytes: number): string {
  const fixed = (Math.max(0, bytes) / BYTES_PER_GB).toFixed(1);
  return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
}

/**
 * The 507 message for a full Workspace: used with one decimal, quota bare,
 * e.g. `Storage full: 2.0 of 2 GB used. Empty Trash or delete old products`.
 * Rounds half up (1.95 GB shows as 2.0).
 */
export function formatStorageFullMessage(usedBytes: number, quotaBytes: number): string {
  const used = (Math.round((Math.max(0, usedBytes) / BYTES_PER_GB) * 10) / 10).toFixed(1);
  return `Storage full: ${used} of ${formatGb(quotaBytes)} GB used. Empty Trash or delete old products`;
}

/** Whole percent of `limit` used (can pass 100); 0 when there is no limit. */
export function storagePercent(used: number, limit: number): number {
  if (!(limit > 0)) return 0;
  return Math.round((Math.max(0, used) / limit) * 100);
}
