import { describe, it, expect, vi } from "vitest";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { UnsupportedImageSourceError } from "@/services/errors";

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
  it.each([
    ["main", { mainImages: ["http://169.254.169.254/latest/meta-data/"] }],
    ["variation", { variationImages: [{ name: "Red", url: "https://evil.test/a.jpg" }] }],
    ["description", { descriptionImages: ["http://ae01.alicdn.com/a.jpg"] }],
  ])("rejects a non-allowlisted %s image URL before writing", async (_role, images) => {
    await expect(
      ingestAliExpressProduct(untouchableDb, { ...base, ...images })
    ).rejects.toBeInstanceOf(UnsupportedImageSourceError);
  });
});
