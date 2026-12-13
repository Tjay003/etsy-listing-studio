import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = {
  exchangeCodeForSession: vi.fn(),
  getUser: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => ({ auth }),
}));

vi.mock("@/services/user-profile-service", () => ({
  getPostSignInPath: (origin?: string) => `${origin ?? ""}/catalog`,
  syncUserProfileOnLogin: vi.fn(async () => undefined),
}));

import { GET } from "@/app/auth/callback/route";

const ORIGIN = "http://localhost:3000";

async function callback(query: string) {
  const res = await GET(new NextRequest(`${ORIGIN}/auth/callback${query}`));
  return res.headers.get("location");
}

describe("GET /auth/callback", () => {
  beforeEach(() => {
    auth.exchangeCodeForSession.mockReset().mockResolvedValue({ error: null });
    auth.getUser.mockReset().mockResolvedValue({ data: { user: null } });
  });

  it("redirects to a valid next path after sign-in", async () => {
    const next = encodeURIComponent("/studio/abc?tab=copy");
    expect(await callback(`?code=c1&next=${next}`)).toBe(`${ORIGIN}/studio/abc?tab=copy`);
  });

  it("falls back to the default landing page without next", async () => {
    expect(await callback("?code=c1")).toBe(`${ORIGIN}/catalog`);
  });

  it.each(["https://evil.com", "//evil.com", "/\\evil.com", "/sign-in"])(
    "ignores the unsafe next %s",
    async (next) => {
      expect(await callback(`?code=c1&next=${encodeURIComponent(next)}`)).toBe(`${ORIGIN}/catalog`);
    },
  );

  it("still sends a failed exchange back to sign-in", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: new Error("bad code") });
    expect(await callback("?code=c1&next=%2Fstudio%2Fabc")).toBe(`${ORIGIN}/sign-in?error=callback`);
  });
});
