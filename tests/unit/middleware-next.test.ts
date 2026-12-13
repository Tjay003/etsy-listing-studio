import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getClaims: async () => ({ data: null, error: new Error("no session") }) },
  }),
}));

import { middleware } from "@/middleware";

const ORIGIN = "http://localhost:3000";

describe("middleware sign-in redirect", () => {
  it("keeps the requested path and query in next", async () => {
    const res = await middleware(new NextRequest(`${ORIGIN}/studio/abc?tab=copy`));
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/studio/abc?tab=copy");
  });

  it("adds no next for the root page", async () => {
    const res = await middleware(new NextRequest(`${ORIGIN}/`));
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.search).toBe("");
  });
});
