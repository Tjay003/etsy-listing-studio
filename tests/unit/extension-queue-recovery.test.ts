import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const backgroundSource = readFileSync(
  path.resolve(process.cwd(), "extension/background.js"),
  "utf8"
);

type QueueItem = {
  id: string;
  status: string;
  updatedAt?: number;
  attempts?: number;
  error?: string;
  tabId?: number | null;
};

type AlarmListener = (alarm: { name: string }) => unknown;

function loadBackground(initialQueue?: Record<string, unknown>) {
  const stored: Record<string, unknown> = initialQueue
    ? { bulkHarvestQueue: initialQueue }
    : {};
  let onAlarm: AlarmListener | null = null;
  const listener = { addListener: vi.fn() };
  const chrome = {
    webRequest: { onCompleted: listener },
    tabs: {
      onRemoved: listener,
      onUpdated: listener,
      create: vi.fn(async () => {
        throw new Error("no tabs in test");
      }),
      remove: vi.fn(async () => {}),
    },
    runtime: { id: "ext-id", onMessage: listener, onStartup: listener, onInstalled: listener },
    alarms: {
      get: vi.fn(async () => undefined),
      create: vi.fn(async () => {}),
      clear: vi.fn(async () => true),
      onAlarm: {
        addListener: (fn: AlarmListener) => {
          onAlarm = fn;
        },
      },
    },
    storage: {
      local: {
        set: vi.fn(async (v: Record<string, unknown>) => Object.assign(stored, v)),
        get: vi.fn(async () => structuredClone(stored)),
      },
      session: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
    },
  };
  const ctx = vm.createContext({
    chrome,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    URL,
    Date,
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  vm.runInContext(backgroundSource, ctx);
  return {
    chrome,
    stored,
    fireAlarm: (name: string) => onAlarm?.({ name }),
    resetStalledItems: ctx.resetStalledItems as (
      items: QueueItem[],
      now: number
    ) => QueueItem[],
  };
}

const NOW = 1_800_000_000_000;
const MIN = 60_000;

describe("resetStalledItems", () => {
  const { resetStalledItems } = loadBackground();

  it("re-queues an item stuck in scraping for 4 minutes and counts the attempt", () => {
    const [item] = resetStalledItems(
      [{ id: "a", status: "scraping", updatedAt: NOW - 4 * MIN }],
      NOW
    );
    expect(item.status).toBe("queued");
    expect(item.attempts).toBe(1);
    expect(item.updatedAt).toBe(NOW);
  });

  it("leaves an item that has been in flight for 1 minute alone", () => {
    const original = { id: "a", status: "uploading", updatedAt: NOW - MIN };
    const [item] = resetStalledItems([original], NOW);
    expect(item).toEqual(original);
  });

  it("fails an item on its 3rd stall", () => {
    const [item] = resetStalledItems(
      [{ id: "a", status: "opening_tab", updatedAt: NOW - 4 * MIN, attempts: 2 }],
      NOW
    );
    expect(item.status).toBe("failed");
    expect(item.attempts).toBe(3);
    expect(item.error).toBe("Stalled 3 times");
  });

  it("does not touch queued, completed or failed items", () => {
    const items = [
      { id: "a", status: "queued", updatedAt: NOW - 10 * MIN },
      { id: "b", status: "completed", updatedAt: NOW - 10 * MIN },
      { id: "c", status: "failed", updatedAt: NOW - 10 * MIN },
    ];
    expect(resetStalledItems(items, NOW)).toEqual(items);
  });

  it("does not mutate its input", () => {
    const items = [{ id: "a", status: "scraping", updatedAt: NOW - 4 * MIN }];
    resetStalledItems(items, NOW);
    expect(items[0].status).toBe("scraping");
  });
});

describe("bulk queue watchdog alarm", () => {
  it("resumes a running queue left with a stalled item after the worker was stopped", async () => {
    const stalledAt = Date.now() - 4 * MIN;
    const { chrome, stored, fireAlarm } = loadBackground({
      status: "running",
      activeTabId: 7,
      items: [
        { id: "a", status: "completed", updatedAt: stalledAt },
        { id: "b", status: "scraping", updatedAt: stalledAt, tabId: 7, cleanUrl: "https://x.test/item/1.html" },
      ],
    });

    await fireAlarm("bulk-queue-tick");
    await vi.waitFor(() => expect(chrome.tabs.create).toHaveBeenCalled());
    await vi.waitFor(() => {
      const queue = stored.bulkHarvestQueue as { items: QueueItem[] };
      expect(queue.items[1].status).toBe("failed");
    });

    const queue = stored.bulkHarvestQueue as { items: QueueItem[] };
    // The stalled item was picked up again (attempt counted) and the orphan tab closed.
    expect(queue.items[1].attempts).toBe(1);
    expect(chrome.tabs.remove).toHaveBeenCalledWith(7);
  });

  it("clears the watchdog when the queue is not running", async () => {
    const { chrome, fireAlarm } = loadBackground({ status: "paused", activeTabId: null, items: [] });
    await fireAlarm("bulk-queue-tick");
    await vi.waitFor(() => expect(chrome.alarms.clear).toHaveBeenCalledWith("bulk-queue-tick"));
  });
});
