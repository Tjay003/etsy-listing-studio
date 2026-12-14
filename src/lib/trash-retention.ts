/** How long a product stays in Trash before the daily job deletes it for good. */
export const TRASH_RETENTION_DAYS = 30;

/** Products trashed before this ISO time are past retention. */
export function trashCutoff(now = new Date()): string {
  return new Date(now.getTime() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}
