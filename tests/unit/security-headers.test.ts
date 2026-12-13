import type { NextConfig } from "next";
import { describe, expect, it } from "vitest";

async function loadNextConfig(): Promise<NextConfig> {
  // A variable specifier keeps tsc from needing types for the .mjs file.
  const specifier = "../../next.config.mjs";
  const mod = (await import(/* @vite-ignore */ specifier)) as { default: NextConfig };
  return mod.default;
}

describe("baseline security headers", () => {
  it("sends the five baseline headers on every path", async () => {
    const config = await loadNextConfig();
    expect(config.headers).toBeTypeOf("function");
    const rules = await config.headers!();
    const all = rules.find((rule) => rule.source === "/:path*");
    expect(all).toBeDefined();

    const headers = Object.fromEntries(all!.headers.map((h) => [h.key, h.value]));
    expect(headers).toEqual({
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    });
  });
});
