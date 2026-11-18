/**
 * Contract between the /harvest page and extension/studio-bridge.js.
 * The page posts STUDIO_* messages on window; the bridge relays them to the
 * extension background worker and posts STUDIO_QUEUE_STATE back.
 */

export const STUDIO_QUEUE_MESSAGE_TYPES = {
  harvestBulk: "STUDIO_HARVEST_BULK",
  pause: "STUDIO_QUEUE_PAUSE",
  resume: "STUDIO_QUEUE_RESUME",
  retry: "STUDIO_QUEUE_RETRY",
  clear: "STUDIO_QUEUE_CLEAR",
  getState: "STUDIO_QUEUE_GET_STATE",
} as const;

export const STUDIO_QUEUE_STATE_TYPE = "STUDIO_QUEUE_STATE";

export type ExtensionItemStatus =
  | "queued"
  | "opening_tab"
  | "scraping"
  | "uploading"
  | "completed"
  | "failed";

export interface ExtensionQueueItem {
  id: string;
  rawUrl?: string;
  cleanUrl: string;
  status: ExtensionItemStatus;
  error?: string;
  itemNumber?: string;
  counts?: { main?: number; variation?: number; description?: number };
  autoQueueCopy?: boolean;
  copyQueued?: boolean;
  copyError?: string;
}

export interface ExtensionQueueState {
  status: "idle" | "running" | "paused" | "completed";
  activeTabId: number | null;
  items: ExtensionQueueItem[];
}

export interface QueueItemView {
  id: string;
  url: string;
  status: "done" | "running" | "failed" | "wait";
  note: string;
  tag: string;
}

export function buildHarvestBulkMessage(urls: string[], autoQueueCopy: boolean) {
  return {
    type: STUDIO_QUEUE_MESSAGE_TYPES.harvestBulk,
    urls,
    autoQueueCopy,
  };
}

export function parseQueueStateMessage(data: unknown): ExtensionQueueState | null {
  if (!data || typeof data !== "object") return null;
  const msg = data as { type?: unknown; queue?: Partial<ExtensionQueueState> };
  if (msg.type !== STUDIO_QUEUE_STATE_TYPE || !msg.queue) return null;
  return {
    status: msg.queue.status ?? "idle",
    activeTabId: msg.queue.activeTabId ?? null,
    items: Array.isArray(msg.queue.items) ? msg.queue.items : [],
  };
}

const RUNNING_NOTES: Record<string, string> = {
  opening_tab: "Opening background tab…",
  scraping: "Scraping page and description images…",
  uploading: "Ingesting into Studio…",
};

export function toQueueItemViews(items: ExtensionQueueItem[]): QueueItemView[] {
  return items.map((item) => {
    const url = item.cleanUrl.replace(/^https?:\/\//, "");
    switch (item.status) {
      case "completed": {
        const c = item.counts;
        const counts = c
          ? ` · M ${c.main ?? 0} · V ${c.variation ?? 0} · D ${c.description ?? 0}`
          : "";
        const copy = item.copyQueued
          ? " · copy queued"
          : item.copyError
            ? " · copy job failed"
            : "";
        return {
          id: item.id,
          url,
          status: "done" as const,
          note: `Sent as ${item.itemNumber ?? "product"}${counts}${copy}`,
          tag: item.itemNumber ?? "Done",
        };
      }
      case "failed":
        return {
          id: item.id,
          url,
          status: "failed" as const,
          note: item.error ?? "Harvest failed",
          tag: "Failed",
        };
      case "queued":
        return { id: item.id, url, status: "wait" as const, note: "Waiting", tag: "Next" };
      default:
        return {
          id: item.id,
          url,
          status: "running" as const,
          note: RUNNING_NOTES[item.status] ?? "Working…",
          tag: "Tab open",
        };
    }
  });
}
