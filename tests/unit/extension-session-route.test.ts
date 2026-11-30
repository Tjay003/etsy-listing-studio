import { describe, it, expect, vi, beforeEach } from "vitest";

const auth = {
  getUser: vi.fn(),
  getSession: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => ({ auth }),
}));

vi.mock("@/services/workspace-service", () => ({
  getActiveContext: vi.fn(async () => ({
    workspace: { id: "ws-1", name: "WS" },
    shopProfiles: [{ id: "shop-1", shop_name: "Shop", next_item_number: 3 }],
  })),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({ get: () => undefined }),
}));

import * as route from "@/app/api/extension/session/route";

const user = { id: "user-1", email: "op@example.com" };
const session = {
  access_token: "access",
  refresh_token: "refresh",
  expires_at: 123,
  user,
};

function accessControlHeaders(res: Response) {
  return [...res.headers.keys()].filter((k) => k.toLowerCase().startsWith("access-control-"));
}

describe("GET /api/extension/session", () => {
  beforeEach(() => {
    auth.getUser.mockReset();
    auth.getSession.mockReset();
  });

  it("returns tokens same-origin only: no CORS headers, no caching", async () => {
    auth.getUser.mockResolvedValue({ data: { user }, error: null });
    auth.getSession.mockResolvedValue({ data: { session } });

    const res = await route.GET();
    const body = await res.json();

    expect(body.authenticated).toBe(true);
    expect(body.accessToken).toBe("access");
    expect(accessControlHeaders(res)).toEqual([]);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("has no CORS headers or caching when signed out", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    auth.getSession.mockResolvedValue({ data: { session: null } });

    const res = await route.GET();

    expect((await res.json()).authenticated).toBe(false);
    expect(accessControlHeaders(res)).toEqual([]);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("treats an unverified cookie session as signed out", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new Error("bad jwt") });
    auth.getSession.mockResolvedValue({ data: { session } });

    const body = await (await route.GET()).json();

    expect(body.authenticated).toBe(false);
    expect(body.accessToken).toBeUndefined();
  });

  it("does not answer CORS preflight", () => {
    expect((route as Record<string, unknown>).OPTIONS).toBeUndefined();
  });
});
