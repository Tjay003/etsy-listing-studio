import { describe, it, expect, vi } from "vitest";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { UnsupportedImageSourceError } from "@/services/errors";
import { normalizeSupplierImageUrl } from "@/lib/image-fetch";

// Any DB access means a bad row could be written; the URL check must run first.
const untouchableDb = {
  from: vi.fn(() => {
    throw new Error("db should not be touched");
  }),
  rpc: vi.fn(() => {
    throw new Error("db should not be touched");
  }),
} as never;

const base = {
  workspaceId: "ws-1",
  shopProfileId: "shop-1",
  sourceUrl: "https://www.aliexpress.com/item/1005001234567890.html",
  title: "Test",
  mainImages: [] as string[],
};

describe("ingestAliExpressProduct image URL allowlist", () => {
  it("rejects before writing when every main image is outside the allowlist", async () => {
    await expect(
      ingestAliExpressProduct(untouchableDb, {
        ...base,
        mainImages: ["http://169.254.169.254/latest/meta-data/", "https://evil.test/a.jpg"],
      })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
  });
});

describe("normalizeSupplierImageUrl", () => {
  it.each([
    ["https://ae01.alicdn.com/a.jpg", "https://ae01.alicdn.com/a.jpg"],
    ["http://ae01.alicdn.com/a.jpg", "https://ae01.alicdn.com/a.jpg"],
    ["//ae01.alicdn.com/a.jpg", "https://ae01.alicdn.com/a.jpg"],
    ["  HTTP://ae01.alicdn.com/a.jpg ", "https://ae01.alicdn.com/a.jpg"],
  ])("accepts %s as %s", (input, expected) => {
    expect(normalizeSupplierImageUrl(input)).toBe(expected);
  });

  it.each([
    "http://169.254.169.254/latest/meta-data/",
    "https://evil.test/a.jpg",
    "ftp://ae01.alicdn.com/a.jpg",
    "not a url",
  ])("drops %s", (input) => {
    expect(normalizeSupplierImageUrl(input)).toBeNull();
  });
});
