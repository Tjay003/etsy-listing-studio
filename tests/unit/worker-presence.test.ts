import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  resolveWorkerPresence,
  isQueuedWithoutWorker,
} from "@/lib/worker-presence";
import { getWorkerPresence } from "@/services/worker-token-service";
import type { Db } from "@/services/errors";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));

import { getApiAuthContext } from "@/lib/api-auth";
import { UnauthorizedError } from "@/services/errors";
import { GET } from "@/app/api/workspaces/[workspaceId]/worker-presence/route";

const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const secondsAgo = (s: number) => new Date(NOW - s * 1000).toISOString();

describe("resolveWorkerPresence", () => {
  it("is online when a live token was used 10 s ago", () => {
    const presence = resolveWorkerPresence(
      [{ last_used_at: secondsAgo(10), revoked_at: null }],
      NOW
    );
    expect(presence).toEqual({ state: "online", lastSeenAt: secondsAgo(10) });
  });

  it("is not_seen when the last use was 31 s ago", () => {
    const presence = resolveWorkerPresence(
      [{ last_used_at: secondsAgo(31), revoked_at: null }],
      NOW
    );
    expect(presence).toEqual({ state: "not_seen", lastSeenAt: secondsAgo(31) });
  });

  it("ignores revoked tokens even if they were used recently", () => {
    const presence = resolveWorkerPresence(
      [
        { last_used_at: secondsAgo(2), revoked_at: secondsAgo(1) },
        { last_used_at: null, revoked_at: null },
      ],
      NOW
    );
    expect(presence).toEqual({ state: "not_seen", lastSeenAt: null });
  });

  it("uses the most recent live token", () => {
    const presence = resolveWorkerPresence(
      [
        { last_used_at: secondsAgo(300), revoked_at: null },
        { last_used_at: secondsAgo(5), revoked_at: null },
      ],
      NOW
    );
    expect(presence.state).toBe("online");
    expect(presence.lastSeenAt).toBe(secondsAgo(5));
  });
});

describe("isQueuedWithoutWorker", () => {
  const notSeen = { state: "not_seen" as const, lastSeenAt: null };

  it("nudges when a job is queued for 60 s and no worker is seen", () => {
    expect(
      isQueuedWithoutWorker({ status: "queued", created_at: secondsAgo(60) }, notSeen, NOW)
    ).toBe(true);
  });

  it("does not nudge before 60 s, when online, or when not queued", () => {
    expect(
      isQueuedWithoutWorker({ status: "queued", created_at: secondsAgo(59) }, notSeen, NOW)
    ).toBe(false);
    expect(
      isQueuedWithoutWorker(
        { status: "queued", created_at: secondsAgo(120) },
        { state: "online", lastSeenAt: secondsAgo(3) },
        NOW
      )
    ).toBe(false);
    expect(
      isQueuedWithoutWorker({ status: "processing", created_at: secondsAgo(120) }, notSeen, NOW)
    ).toBe(false);
    expect(
      isQueuedWithoutWorker({ status: "queued", created_at: secondsAgo(120) }, null, NOW)
    ).toBe(false);
  });
});

describe("getWorkerPresence", () => {
  it("reads only live tokens for the workspace", async () => {
    const eq = vi.fn();
    const is = vi.fn(async () => ({
      data: [{ last_used_at: secondsAgo(4), revoked_at: null }],
      error: null,
    }));
    const db = {
      from: vi.fn(() => ({
        select: vi.fn(() => {
          const chain = {
            eq: (...args: unknown[]) => {
              eq(...args);
              return chain;
            },
            is,
          };
          return chain;
        }),
      })),
    } as unknown as Db;

    const presence = await getWorkerPresence(db, "ws-1", NOW);

    expect(db.from).toHaveBeenCalledWith("workspace_worker_tokens");
    expect(eq).toHaveBeenCalledWith("workspace_id", "ws-1");
    expect(is).toHaveBeenCalledWith("revoked_at", null);
    expect(presence).toEqual({ state: "online", lastSeenAt: secondsAgo(4) });
  });
});

describe("GET /api/workspaces/[workspaceId]/worker-presence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns presence for an authorized workspace", async () => {
    const db = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            is: vi.fn(async () => ({ data: [], error: null })),
          })),
        })),
      })),
    };
    vi.mocked(getApiAuthContext).mockResolvedValue({
      client: db,
      user: { id: "user-1", email: "owner@example.com" },
      workspaceId: "ws-1",
      activeShopId: "shop-1",
      authMethod: "session",
    } as never);

    const req = new Request("http://localhost/api/workspaces/ws-1/worker-presence");
    const res = await GET(req, { params: Promise.resolve({ workspaceId: "ws-1" }) });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      presence: { state: "not_seen", lastSeenAt: null },
    });
    expect(getApiAuthContext).toHaveBeenCalledWith(req, "ws-1");
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(getApiAuthContext).mockRejectedValue(new UnauthorizedError());
    const req = new Request("http://localhost/api/workspaces/ws-1/worker-presence");
    const res = await GET(req, { params: Promise.resolve({ workspaceId: "ws-1" }) });
    expect(res.status).toBe(401);
  });
});
