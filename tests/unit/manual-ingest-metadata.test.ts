import { describe, it, expect, vi, beforeEach } from "vitest";
import { ingestManualProduct } from "@/services/ingest-service";
import { createBaseJpeg, createBasePng } from "../helpers/synthetic-images";

const uploadMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@/services/storage-service", () => ({
  getStorageService: () => ({
    upload: uploadMock,
    getPublicUrl: (key: string) => `https://cdn.example.com/${key}`,
  }),
}));

function makeMockDb() {
  const insertedProducts: Record<string, unknown>[] = [];

  const db = {
    rpc: vi.fn().mockResolvedValue({ data: 42, error: null }),
    from: vi.fn((table: string) => {
      if (table === "source_products") {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedProducts.push(row);
            return {
              select: () => ({
                single: () =>
                  Promise.resolve({
                    data: { id: "prod-1", ...row },
                    error: null,
                  }),
              }),
            };
          },
          update: () => ({
            eq: () => Promise.resolve({ data: null, error: null }),
          }),
        };
      }
      if (table === "product_images") {
        return {
          insert: (rows: Record<string, unknown>[]) => ({
            select: () =>
              Promise.resolve({
                data: rows.map((r, i) => ({ id: `img-${i}`, ...r })),
                error: null,
              }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  return { db: db as never, insertedProducts };
}

describe("ingestManualProduct universal metadata", () => {
  beforeEach(() => {
    uploadMock.mockClear();
  });

  it("persists sourceUrl, supplierPrice, descriptionText, specs and derives source_domain", async () => {
    const { db, insertedProducts } = makeMockDb();
    const res = await ingestManualProduct(db, {
      workspaceId: "ws-1",
      shopProfileId: "shop-1",
      title: "Fluted Oak Sideboard",
      notes: "Solid oak doors",
      sourceUrl: "https://www.wayfair.com/furniture/pdp/fluted-sideboard.html?ref=123",
      supplierPrice: "$420.00",
      descriptionText: "Solid oak sideboard with adjustable shelves.",
      specs: { Material: "Solid Oak", Width: "160 cm" },
      files: [
        {
          filename: "hero.jpg",
          buffer: await createBaseJpeg(),
          contentType: "image/jpeg",
        },
      ],
    });

    expect(res.itemNumber).toBe("#042");
    expect(insertedProducts).toHaveLength(1);
    expect(insertedProducts[0]).toMatchObject({
      source_url: "https://www.wayfair.com/furniture/pdp/fluted-sideboard.html",
      source_domain: "wayfair.com",
      supplier_price: "$420.00",
      description_text: "Solid oak sideboard with adjustable shelves.",
      specs: { Material: "Solid Oak", Width: "160 cm" },
      notes: "Solid oak doors",
    });
  });

  it("defaults source_domain to manual and source_url to null when omitted", async () => {
    const { db, insertedProducts } = makeMockDb();
    await ingestManualProduct(db, {
      workspaceId: "ws-1",
      shopProfileId: "shop-1",
      title: "Custom Table",
      files: [
        {
          filename: "photo.png",
          buffer: await createBasePng(),
          contentType: "image/png",
        },
      ],
    });

    expect(insertedProducts[0]).toMatchObject({
      source_url: null,
      source_domain: "manual",
      supplier_price: null,
      description_text: "",
      specs: {},
    });
  });
});
