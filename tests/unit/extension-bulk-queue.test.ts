import { describe, it, expect } from "vitest";
import {
  extractAliExpressId,
  cleanProductSourceUrl,
  formatItemNumber,
} from "@/lib/domain/item-numbering";

describe("Extension Bulk Harvest Queue logic", () => {
  it("normalizes diverse AliExpress URLs to canonical /item/{id}.html", () => {
    const urls = [
      "https://www.aliexpress.us/item/1005006213884512.html?spm=a2g0o.productlist.0.0",
      "https://aliexpress.com/item/3256805740019931.html",
      "https://m.aliexpress.com/item/1005004887120036.html?srcSns=sns_Copy",
    ];

    const cleaned = urls.map((u) => cleanProductSourceUrl(u));
    expect(cleaned).toEqual([
      "https://www.aliexpress.com/item/1005006213884512.html",
      "https://www.aliexpress.com/item/3256805740019931.html",
      "https://www.aliexpress.com/item/1005004887120036.html",
    ]);

    const ids = urls.map((u) => extractAliExpressId(u));
    expect(ids).toEqual([
      "1005006213884512",
      "3256805740019931",
      "1005004887120036",
    ]);
  });

  it("calculates sequential item numbers and formats correctly", () => {
    let nextNum = 42;
    const assignItemNumber = () => formatItemNumber(nextNum++);

    expect(assignItemNumber()).toBe("#042");
    expect(assignItemNumber()).toBe("#043");
    expect(assignItemNumber()).toBe("#044");
  });

  it("handles empty or invalid URLs gracefully", () => {
    expect(cleanProductSourceUrl("")).toBe("");
    expect(extractAliExpressId("https://google.com")).toBeNull();
  });
});
