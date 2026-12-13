import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/safe-next-path";

describe("safeNextPath", () => {
  it.each([
    "/studio/abc?tab=copy",
    "/catalog",
    "/studio/abc#copy",
    "/sign-in-help",
    "/authors",
  ])("allows the same-origin path %s", (value) => {
    expect(safeNextPath(value)).toBe(value);
  });

  it.each([
    ["an absolute URL", "https://evil.com"],
    ["a protocol-relative URL", "//evil.com"],
    ["a backslash host", "/\\evil.com"],
    ["a backslash later in the path", "/x/..\\..\\\\evil.com"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a relative path", "studio/abc"],
    ["a tab that the URL parser strips", "/\t/evil.com"],
    ["a newline", "/catalog\nSet-Cookie: x=1"],
    ["the sign-in page", "/sign-in"],
    ["the sign-in page with a query", "/sign-in?next=/catalog"],
    ["a dot-segment back to sign-in", "/studio/../sign-in"],
    ["the auth callback", "/auth/callback?code=1"],
    ["the auth root", "/auth"],
    ["an empty string", ""],
    ["null", null],
    ["undefined", undefined],
  ])("blocks %s", (_label, value) => {
    expect(safeNextPath(value)).toBeNull();
  });
});
