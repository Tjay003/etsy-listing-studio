import { describe, it, expect } from "vitest";
import {
  formatItemNumber,
  parseItemNumber,
  cleanProductSourceUrl,
  extractAliExpressId,
} from "@/lib/domain/item-numbering";

describe("item-numbering & url helpers", () => {
  it("formats item numbers to 3 digits minimum with # prefix", () => {
    expect(formatItemNumber(1)).toBe("#001");
    expect(formatItemNumber(42)).toBe("#042");
    expect(formatItemNumber(128)).toBe("#128");
    expect(formatItemNumber(1005)).toBe("#1005");
  });

  it("parses item numbers from strings", () => {
    expect(parseItemNumber("#042")).toBe(42);
    expect(parseItemNumber("042")).toBe(42);
    expect(parseItemNumber("#1")).toBe(1);
    expect(parseItemNumber("invalid")).toBeNull();
  });

  it("extracts AliExpress product ID and cleans product URL", () => {
    const rawUrl =
      "https://www.aliexpress.us/item/1005006213884512.html?spm=a2g0o.productlist.0.0.1234&algo_pvid=5678";
    expect(extractAliExpressId(rawUrl)).toBe("1005006213884512");
    expect(cleanProductSourceUrl(rawUrl)).toBe(
      "https://www.aliexpress.com/item/1005006213884512.html"
    );
  });
});
