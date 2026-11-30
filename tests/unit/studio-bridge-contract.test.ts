import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  STUDIO_QUEUE_MESSAGE_TYPES,
  buildHarvestBulkMessage,
  parseQueueStateMessage,
  toQueueItemViews,
} from "@/lib/harvest-queue-bridge";

const bridgeSource = readFileSync(
  path.resolve(process.cwd(), "extension/studio-bridge.js"),
  "utf8"
);

async function loadBridge(queue: unknown) {
  const posted: Array<Record<string, unknown>> = [];
  const sent: Array<Record<string, unknown>> = [];
  const listeners: Array<(e: unknown) => void> = [];
  const win: Record<string, unknown> = {
    location: { origin: "http://localhost:3000" },
    postMessage: (m: Record<string, unknown>) => posted.push(m),
    addEventListener: (_t: string, fn: (e: unknown) => void) => listeners.push(fn),
  };
  const chrome = {
    runtime: {
      lastError: undefined,
      sendMessage: (
        msg: Record<string, unknown>,
        cb?: (r: unknown) => void
      ) => {
        sent.push(msg);
        cb?.(
          msg.action === "GET_QUEUE_STATE"
            ? { success: true, queue }
            : { success: true }
        );
      },
    },
    storage: { onChanged: { addListener: vi.fn() } },
  };
  const ctx = vm.createContext({
    window: win,
    chrome,
    console: { log: () => {}, warn: () => {} },
    document: {
      documentElement: { setAttribute: () => {} },
      addEventListener: () => {},
    },
    fetch: async () => ({ ok: false, json: async () => ({}) }),
  });
  await vm.runInContext(bridgeSource, ctx);
  const dispatch = (data: Record<string, unknown>) =>
    listeners.forEach((fn) => fn({ source: win, data }));
  return { posted, sent, dispatch };
}

describe("studio bridge message contract", () => {
  const queue = { status: "running", activeTabId: 1, items: [] };

  it("relays each STUDIO_* message to its extension action", async () => {
    const mapping: Array<[string, string]> = [
      [STUDIO_QUEUE_MESSAGE_TYPES.harvestBulk, "ENQUEUE_BULK_URLS"],
      [STUDIO_QUEUE_MESSAGE_TYPES.pause, "PAUSE_QUEUE"],
      [STUDIO_QUEUE_MESSAGE_TYPES.resume, "RESUME_QUEUE"],
      [STUDIO_QUEUE_MESSAGE_TYPES.retry, "RETRY_FAILED_QUEUE"],
      [STUDIO_QUEUE_MESSAGE_TYPES.clear, "CLEAR_QUEUE"],
      [STUDIO_QUEUE_MESSAGE_TYPES.getState, "GET_QUEUE_STATE"],
    ];
    for (const [type, action] of mapping) {
      const { sent, dispatch } = await loadBridge(queue);
      dispatch({ type });
      expect(sent[0].action).toBe(action);
    }
  });

  it("forwards urls and autoQueueCopy on bulk enqueue and posts STUDIO_QUEUE_STATE back", async () => {
    const { sent, posted, dispatch } = await loadBridge(queue);
    dispatch(buildHarvestBulkMessage(["https://aliexpress.com/item/1.html"], true));
    expect(sent[0]).toEqual({
      action: "ENQUEUE_BULK_URLS",
      urls: ["https://aliexpress.com/item/1.html"],
      autoQueueCopy: true,
    });
    expect(sent[1]).toEqual({ action: "GET_QUEUE_STATE" });
    const state = posted.find((m) => m.type === "STUDIO_QUEUE_STATE");
    expect(state?.queue).toEqual(queue);
  });

  it("ignores unrelated messages", async () => {
    const { sent, dispatch } = await loadBridge(queue);
    dispatch({ type: "SOMETHING_ELSE" });
    expect(sent).toHaveLength(0);
  });
});

const backgroundSource = readFileSync(
  path.resolve(process.cwd(), "extension/background.js"),
  "utf8"
);

type MessageListener = (
  request: Record<string, unknown>,
  sender: Record<string, unknown>,
  sendResponse: (r: unknown) => void
) => unknown;

function loadBackground() {
  const stored: Record<string, unknown> = {};
  let onMessage: MessageListener | null = null;
  const listener = { addListener: vi.fn() };
  const chrome = {
    webRequest: { onCompleted: listener },
    tabs: { onRemoved: listener, onUpdated: listener },
    runtime: {
      id: "ext-id",
      onMessage: {
        addListener: (fn: MessageListener) => {
          onMessage = fn;
        },
      },
    },
    storage: {
      local: {
        set: vi.fn(async (v: Record<string, unknown>) => Object.assign(stored, v)),
        get: vi.fn(async () => ({ ...stored })),
      },
      session: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
    },
  };
  const ctx = vm.createContext({
    chrome,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    URL,
    setTimeout,
  });
  vm.runInContext(backgroundSource, ctx);
  const send = (session: Record<string, unknown>, origin: string) => {
    const responses: unknown[] = [];
    onMessage!(
      { action: "STUDIO_AUTH_SYNC", session },
      { id: "ext-id", origin, url: `${origin}/catalog`, tab: { id: 1 } },
      (r) => responses.push(r)
    );
    return responses[0] as { ok: boolean };
  };
  return { stored, send };
}

describe("background STUDIO_AUTH_SYNC origin allowlist", () => {
  const session = { accessToken: "tok", workspace: { id: "ws" }, studioUrl: "" };

  it("rejects a session synced from another localhost dev server", () => {
    const { stored, send } = loadBackground();
    const res = send({ ...session, studioUrl: "http://localhost:5173" }, "http://localhost:5173");
    expect(res.ok).toBe(false);
    expect(stored.studioSession).toBeUndefined();
  });

  it.each([
    "https://etsy-listing-studio-eight.vercel.app",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ])("accepts a session synced from the Studio origin %s", (origin) => {
    const { stored, send } = loadBackground();
    const res = send({ ...session, studioUrl: origin }, origin);
    expect(res.ok).toBe(true);
    expect((stored.studioSession as { studioUrl: string }).studioUrl).toBe(origin);
  });

  it("ignores a studioUrl that is not an allowlisted Studio origin", () => {
    const { stored, send } = loadBackground();
    send({ ...session, studioUrl: "https://evil.test" }, "http://localhost:3000");
    expect((stored.studioSession as { studioUrl: string }).studioUrl).toBe(
      "http://localhost:3000"
    );
  });
});

describe("extension manifest", () => {
  const manifest = JSON.parse(
    readFileSync(path.resolve(process.cwd(), "extension/manifest.json"), "utf8")
  ) as { content_scripts: Array<{ js: string[]; matches: string[] }> };

  it("injects the studio bridge only on Studio origins", () => {
    const bridge = manifest.content_scripts.find((c) => c.js.includes("studio-bridge.js"));
    expect(bridge?.matches.sort()).toEqual(
      [
        "http://127.0.0.1:3000/*",
        "http://localhost:3000/*",
        "https://etsy-listing-studio-eight.vercel.app/*",
      ].sort()
    );
  });
});

describe("harvest queue view mapping", () => {
  it("parses state messages and rejects others", () => {
    expect(parseQueueStateMessage({ type: "nope" })).toBeNull();
    expect(
      parseQueueStateMessage({
        type: "STUDIO_QUEUE_STATE",
        queue: { status: "paused", items: [] },
      })
    ).toEqual({ status: "paused", activeTabId: null, items: [] });
  });

  it("maps extension statuses to UI statuses", () => {
    const views = toQueueItemViews([
      {
        id: "1",
        cleanUrl: "https://www.aliexpress.com/item/1.html",
        status: "completed",
        itemNumber: "#032",
        counts: { main: 6, variation: 4, description: 18 },
        copyQueued: true,
      },
      { id: "2", cleanUrl: "https://x/item/2.html", status: "failed", error: "boom" },
      { id: "3", cleanUrl: "https://x/item/3.html", status: "scraping" },
      { id: "4", cleanUrl: "https://x/item/4.html", status: "queued" },
    ]);
    expect(views.map((v) => v.status)).toEqual(["done", "failed", "running", "wait"]);
    expect(views[0].note).toBe("Sent as #032 · M 6 · V 4 · D 18 · copy queued");
    expect(views[1].note).toBe("boom");
  });
});
