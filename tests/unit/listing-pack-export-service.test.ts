import { describe, it, expect, vi } from "vitest";
import {
  fetchProductExportBundle,
  fetchBatchProductExportBundles,
} from "@/services/listing-pack-export-service";

describe("ListingPackExportService (Seam C)", () => {
  it("consolidates draft & approved scenes query logic via fetchProductExportBundle & fetchBatchProductExportBundles", async () => {
    const mockDrafts = [
      {
        id: "d-1",
        product_id: "prod-1",
        version: 1,
        title: "Draft V1",
        review_status: "needs_review",
      },
      {
        id: "d-2",
        product_id: "prod-1",
        version: 2,
        title: "Draft V2 Approved",
        review_status: "approved",
      },
      {
        id: "d-3",
        product_id: "prod-2",
        version: 1,
        title: "Draft Prod 2",
        review_status: "needs_review",
      },
    ];

    const mockScenes = [
      { id: "s-1", product_id: "prod-1", preset_key: "hero" },
      { id: "s-2", product_id: "prod-1", preset_key: "lifestyle" },
      { id: "s-3", product_id: "prod-2", preset_key: "flatlay" },
    ];

    const mockClient = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            in: vi.fn((_col: string, ids: string[]) => ({
              order: vi.fn(() =>
                Promise.resolve({
                  data: mockDrafts.filter((d) => ids.includes(d.product_id)),
                })
              ),
              then: (resolve: any) =>
                resolve({
                  data: mockScenes.filter((s) => ids.includes(s.product_id)),
                }),
            })),
          })),
        })),
      })),
    };

    const bundle1 = await fetchProductExportBundle(mockClient, "ws-1", "prod-1");
    // Should prefer approved draft V2 over V1
    expect(bundle1.draft?.title).toBe("Draft V2 Approved");
    expect(bundle1.sceneVariants).toHaveLength(2);

    const batchBundles = await fetchBatchProductExportBundles(mockClient, "ws-1", [
      "prod-1",
      "prod-2",
    ]);
    expect(batchBundles.get("prod-1")?.draft?.title).toBe("Draft V2 Approved");
    expect(batchBundles.get("prod-2")?.draft?.title).toBe("Draft Prod 2");
    expect(batchBundles.get("prod-2")?.sceneVariants).toHaveLength(1);
  });
});
