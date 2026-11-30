import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({ getApiAuthContext: vi.fn() }));
vi.mock("@/services/copywriting-service", () => ({ claimNextJob: vi.fn() }));

import { getApiAuthContext } from "@/lib/api-auth";
import { claimNextJob } from "@/services/copywriting-service";
import { POST } from "@/app/api/workspaces/[workspaceId]/jobs/claim-next/route";
import { WORKER_PROTOCOL_VERSION, WORKER_VERSION_HEADER } from "@/lib/cli-sandbox";

const WS = "ws-1";
const params = { params: { workspaceId: WS } };
const auth = (authMethod: "session" | "worker_token") =>
  vi.mocked(getApiAuthContext).mockResolvedValue({
    client: {} as never,
    user: { id: "u-1", email: "x@example.com" },
    workspaceId: WS,
    activeShopId: "shop-1",
    authMethod,
  });
const claim = (headers: Record<string, string> = {}) =>
  POST(new Request(`http://localhost/api/workspaces/${WS}/jobs/claim-next`, { method: "POST", headers }), params);

describe("POST claim-next worker version gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(claimNextJob).mockResolvedValue(null as never);
  });

  it("refuses an old downloaded worker (no version header) with 426 and claims nothing", async () => {
    auth("worker_token");
    const res = await claim();
    expect(res.status).toBe(426);
    expect((await res.json()).code).toBe("WORKER_OUTDATED");
    expect(claimNextJob).not.toHaveBeenCalled();
  });

  it("refuses a worker reporting an older version", async () => {
    auth("worker_token");
    const res = await claim({ [WORKER_VERSION_HEADER]: String(WORKER_PROTOCOL_VERSION - 1) });
    expect(res.status).toBe(426);
  });

  it("lets the current worker claim", async () => {
    auth("worker_token");
    const res = await claim({ [WORKER_VERSION_HEADER]: String(WORKER_PROTOCOL_VERSION) });
    expect(res.status).toBe(200);
    expect(claimNextJob).toHaveBeenCalledOnce();
  });

  it("does not gate signed-in browser sessions", async () => {
    auth("session");
    const res = await claim();
    expect(res.status).toBe(200);
  });
});
