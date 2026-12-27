import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));
vi.mock("@/services/ingest-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/ingest-service")>();
  return {
    ...actual,
    updateProduct: vi.fn(),
    softDeleteProduct: vi.fn(),
    setReferenceImage: vi.fn(),
  };
});
vi.mock("@/services/google-sheets-sync-service", () => ({
  readSheetSyncState: vi.fn(async () => null),
  markSheetRowStale: vi.fn(),
  normalizeSheetPrice: vi.fn((v: unknown) => v ?? null),
  shouldResyncSheetRow: vi.fn(() => false),
}));

import { getApiAuthContext } from "@/lib/api-auth";
import { updateProduct } from "@/services/ingest-service";
import { PATCH } from "@/app/api/workspaces/[workspaceId]/products/[productId]/route";

function patch(body: unknown) {
  return PATCH(
    new Request("http://localhost/api/workspaces/ws-1/products/prod-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ workspaceId: "ws-1", productId: "prod-1" }) }
  );
}

describe("PATCH /api/workspaces/[workspaceId]/products/[productId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getApiAuthContext).mockResolvedValue({
      client: {} as never,
      user: { id: "owner", email: "" },
      workspaceId: "ws-1",
      activeShopId: "shop-1",
      authMethod: "session",
    });
    vi.mocked(updateProduct).mockResolvedValue({
      id: "prod-1",
      workspace_id: "ws-1",
      quotation_price: "$18.50",
      custom_listing_price: "59.00",
      status: "published",
    } as never);
  });

  it("rejects non-object request bodies with 400", async () => {
    for (const badBody of [null, "hello", 42, ["a"], true]) {
      const res = await patch(badBody);
      expect(res.status).toBe(400);
    }
    expect(updateProduct).not.toHaveBeenCalled();
  });

  it("rejects invalid custom_listing_price values with 400", async () => {
    const tooLong = "1".repeat(65);
    for (const badPrice of ["=1+1", "=SUM(A1)", "TBD", "[object Object]", { a: 1 }, 99, tooLong]) {
      const res = await patch({ custom_listing_price: badPrice });
      expect(res.status).toBe(400);
    }
    expect(updateProduct).not.toHaveBeenCalled();
  });

  it("rejects invalid status values with 400", async () => {
    const res = await patch({ status: "bogus" });
    expect(res.status).toBe(400);
    expect(updateProduct).not.toHaveBeenCalled();
  });

  it("strips client-supplied last_synced_at and trims valid custom_listing_price", async () => {
    const res = await patch({
      custom_listing_price: " 59.00 ",
      status: "published",
      last_synced_at: "2020-01-01T00:00:00Z",
    });
    expect(res.status).toBe(200);
    expect(updateProduct).toHaveBeenCalledWith(
      expect.anything(),
      "ws-1",
      "prod-1",
      {
        custom_listing_price: "59.00",
        status: "published",
      }
    );
  });

  it("normalizes empty custom_listing_price to null", async () => {
    const res = await patch({ custom_listing_price: "   " });
    expect(res.status).toBe(200);
    expect(updateProduct).toHaveBeenCalledWith(
      expect.anything(),
      "ws-1",
      "prod-1",
      { custom_listing_price: null }
    );
  });

  it("rejects non-string custom_listing_price inside updateProduct without String() coercion", async () => {
    const actualIngest = await vi.importActual<typeof import("@/services/ingest-service")>(
      "@/services/ingest-service"
    );
    await expect(
      actualIngest.updateProduct({} as never, "ws-1", "prod-1", {
        custom_listing_price: { bad: true } as never,
      })
    ).rejects.toThrow("custom_listing_price must be a string or null");
  });
});
