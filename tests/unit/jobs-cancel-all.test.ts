import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));
vi.mock("@/services/copywriting-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/copywriting-service")>();
  return {
    ...actual,
    cancelQueuedJobs: vi.fn(),
  };
});

import { getApiAuthContext } from "@/lib/api-auth";
import { cancelQueuedJobs as mockedCancelQueuedJobs } from "@/services/copywriting-service";
import { POST } from "@/app/api/workspaces/[workspaceId]/jobs/cancel-all/route";

describe("cancelQueuedJobs service", () => {
  it("cancels only queued jobs scoped to workspaceId and returns cancelledCount and jobs", async () => {
    const { cancelQueuedJobs: realCancelQueuedJobs } = await vi.importActual<
      typeof import("@/services/copywriting-service")
    >("@/services/copywriting-service");

    const updatedRows = [
      { id: "job-1", workspace_id: "ws-1", status: "cancelled" },
      { id: "job-2", workspace_id: "ws-1", status: "cancelled" },
    ];

    const calls: Array<{ method: string; args: unknown[] }> = [];
    const chain = {
      update: (payload: unknown) => {
        calls.push({ method: "update", args: [payload] });
        return chain;
      },
      eq: (col: string, val: unknown) => {
        calls.push({ method: "eq", args: [col, val] });
        return chain;
      },
      select: async () => {
        calls.push({ method: "select", args: [] });
        return { data: updatedRows, error: null };
      },
    };
    const db = {
      from: (table: string) => {
        calls.push({ method: "from", args: [table] });
        return chain;
      },
    };

    const result = await realCancelQueuedJobs(db as never, "ws-1");

    expect(result).toEqual({ cancelledCount: 2, jobs: updatedRows });
    expect(calls.find((c) => c.method === "from")?.args).toEqual(["jobs"]);
    expect(calls.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([
      ["workspace_id", "ws-1"],
      ["status", "queued"],
    ]);
    const updatePayload = calls.find((c) => c.method === "update")?.args[0] as Record<string, unknown>;
    expect(updatePayload.status).toBe("cancelled");
    expect(typeof updatePayload.finished_at).toBe("string");
    expect(typeof updatePayload.updated_at).toBe("string");
  });
});

describe("POST /api/workspaces/[workspaceId]/jobs/cancel-all", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("authenticates, calls cancelQueuedJobs, and returns ok + cancelledCount + jobs", async () => {
    const fakeClient = { tag: "db" };
    vi.mocked(getApiAuthContext).mockResolvedValue({
      client: fakeClient as never,
      user: { id: "u-1", email: "u@studio.local" },
      workspaceId: "ws-1",
      activeShopId: "shop-1",
      authMethod: "session",
    } as never);

    const cancelledJobs = [{ id: "job-1", workspace_id: "ws-1", status: "cancelled" }];
    vi.mocked(mockedCancelQueuedJobs).mockResolvedValue({
      cancelledCount: 1,
      jobs: cancelledJobs as never,
    });

    const req = new Request("http://localhost/api/workspaces/ws-1/jobs/cancel-all", {
      method: "POST",
    });
    const res = await POST(req, { params: Promise.resolve({ workspaceId: "ws-1" }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(getApiAuthContext).toHaveBeenCalledWith(req, "ws-1");
    expect(mockedCancelQueuedJobs).toHaveBeenCalledWith(fakeClient, "ws-1");
    expect(data).toEqual({
      ok: true,
      cancelledCount: 1,
      jobs: cancelledJobs,
    });
  });
});
