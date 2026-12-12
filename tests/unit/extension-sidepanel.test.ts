import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const sidepanelSource = fs.readFileSync(
  path.join(process.cwd(), "extension/sidepanel.js"),
  "utf8"
);

function loadSidepanelHelpers(mockDoc?: Record<string, unknown>, mockLocation?: Record<string, unknown>) {
  const ctx = vm.createContext({
    URL,
    Set,
    Array,
    Object,
    JSON,
    String,
    Math,
    Promise,
    Error,
    Date,
    crypto: globalThis.crypto,
    parseInt,
    parseFloat,
    location: mockLocation ?? { href: "https://example.com/product/1" },
    document: {
      title: "",
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      ...mockDoc,
    },
  });
  vm.runInContext(sidepanelSource, ctx);
  return {
    getStudioUrl: ctx.getStudioUrl as (session?: { studioUrl?: string } | null) => string,
    extractGenericPageData: ctx.extractGenericPageData as () => {
      url: string;
      title: string;
      price: string;
      description: string;
      specs: Record<string, string>;
      images: string[];
    },
    runWithConcurrency: ctx.runWithConcurrency as <T, R>(
      items: T[],
      limit: number,
      worker: (item: T, index: number) => Promise<R>
    ) => Promise<R[]>,
    buildClipSnapshot: ctx.buildClipSnapshot as (params: Record<string, unknown>) => {
      id: string;
      title: string;
      specs: Record<string, unknown>;
      items: Array<{ url?: string; blob?: unknown; filename: string; isSizing?: boolean }>;
      status: string;
      uploadedIndices: Set<number>;
      totalCount: number;
    },
    summarizeUploadQueue: ctx.summarizeUploadQueue as (
      jobs: Array<{ status: string }>
    ) => { active: number; queued: number; done: number; failed: number; total: number },
  };
}

describe("extension/sidepanel.js helpers", () => {
  it("allows only trusted Studio origins and strips trailing slashes", () => {
    const { getStudioUrl } = loadSidepanelHelpers();

    expect(getStudioUrl({ studioUrl: "https://etsy-listing-studio-eight.vercel.app/" })).toBe(
      "https://etsy-listing-studio-eight.vercel.app"
    );
    expect(getStudioUrl({ studioUrl: "http://localhost:3000/" })).toBe("http://localhost:3000");
    expect(getStudioUrl({ studioUrl: "http://127.0.0.1:3000" })).toBe("http://127.0.0.1:3000");
    expect(getStudioUrl({ studioUrl: "https://evil.example.com" })).toBe("http://localhost:3000");
    expect(getStudioUrl(null)).toBe("http://localhost:3000");
  });

  it("extracts JSON-LD metadata, spec tables, and deduplicated >=200px images while filtering junk", () => {
    const ldJson = JSON.stringify({
      "@type": "Product",
      name: "Fluted Solid Oak Sideboard",
      description: "Warm Japandi storage cabinet.",
      image: ["https://cdn.example.com/hero.jpg", "/images/side.jpg"],
      offers: { price: "540.00", priceCurrency: "USD" },
    });

    const tableRows = [
      {
        querySelectorAll: () => [{ innerText: "Material" }, { innerText: "Solid White Oak" }],
      },
      {
        querySelectorAll: () => [{ innerText: "Width:" }, { innerText: "160 cm" }],
      },
    ];

    const imgElements = [
      {
        naturalWidth: 1200,
        naturalHeight: 1200,
        currentSrc: "https://cdn.example.com/hero.jpg",
        getAttribute: (name: string) =>
          name === "data-large_image" ? "https://cdn.example.com/hero-hd.jpg" : null,
      },
      {
        naturalWidth: 48,
        naturalHeight: 48,
        currentSrc: "https://cdn.example.com/tiny-icon.png",
        getAttribute: () => null,
      },
      {
        naturalWidth: 400,
        naturalHeight: 400,
        currentSrc: "https://cdn.example.com/logo.png",
        getAttribute: () => null,
      },
      {
        naturalWidth: 300,
        naturalHeight: 300,
        currentSrc: "https://cdn.example.com/badge.svg",
        getAttribute: () => null,
      },
    ];

    const { extractGenericPageData } = loadSidepanelHelpers(
      {
        title: "Fallback Title",
        querySelector: () => null,
        querySelectorAll: (selector: string) => {
          if (selector === 'script[type="application/ld+json"]') {
            return [{ textContent: ldJson }];
          }
          if (selector === "table tr") return tableRows;
          if (selector === "img") return imgElements;
          return [];
        },
      },
      { href: "https://shop.example.com/items/sideboard" }
    );

    const data = extractGenericPageData();
    expect(data.url).toBe("https://shop.example.com/items/sideboard");
    expect(data.title).toBe("Fluted Solid Oak Sideboard");
    expect(data.price).toBe("USD 540.00");
    expect(data.description).toBe("Warm Japandi storage cabinet.");
    expect(data.specs).toEqual({
      Material: "Solid White Oak",
      Width: "160 cm",
    });
    expect(data.images).toEqual([
      "https://cdn.example.com/hero.jpg",
      "https://shop.example.com/images/side.jpg",
      "https://cdn.example.com/hero-hd.jpg",
    ]);
  });

  it("runWithConcurrency respects the concurrency cap and lets healthy items finish on partial failure", async () => {
    const { runWithConcurrency } = loadSidepanelHelpers();

    let inFlight = 0;
    let maxSeen = 0;
    const items = [0, 1, 2, 3, 4, 5, 6, 7];
    const results = await runWithConcurrency(items, 3, async (n) => {
      inFlight++;
      maxSeen = Math.max(maxSeen, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return n * 2;
    });

    expect(maxSeen).toBeLessThanOrEqual(3);
    expect(results).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);

    const completed: number[] = [];
    await expect(
      runWithConcurrency([10, 20, 30, 40], 2, async (n) => {
        if (n === 20) throw new Error("boom");
        completed.push(n);
        return n;
      })
    ).rejects.toThrow("boom");
    expect(completed.sort((a, b) => a - b)).toEqual([10, 30, 40]);
  });

  it("buildClipSnapshot clones specs/items and initializes a queued job", () => {
    const { buildClipSnapshot } = loadSidepanelHelpers();

    const originalSpecs = { Material: "Oak" };
    const snap = buildClipSnapshot({
      title: "  ",
      notes: "Some notes",
      sourceUrl: "https://example.com/p/1",
      supplierPrice: "$25",
      descriptionText: "Desc",
      specs: originalSpecs,
      orderedItems: [
        { url: "https://cdn.example.com/1.jpg", filename: "1.jpg", isSizing: false },
        { blob: { size: 123 }, filename: "snip.png", isSizing: true },
      ],
      studioUrl: "http://localhost:3000",
      workspaceId: "ws-1",
      shopProfileId: "shop-1",
      accessToken: "tok-1",
    });

    originalSpecs.Material = "Mutated";
    expect(snap.id).toBeTruthy();
    expect(snap.title).toBe("Clipped Product");
    expect(snap.specs).toEqual({ Material: "Oak" });
    expect(snap.status).toBe("queued");
    expect(snap.totalCount).toBe(2);
    expect(snap.uploadedIndices.size).toBe(0);
    expect(snap.items).toHaveLength(2);
    expect(snap.items[0].isSizing).toBe(false);
    expect(snap.items[1].isSizing).toBe(true);
  });

  it("summarizeUploadQueue counts active, queued, done, failed, and total jobs", () => {
    const { summarizeUploadQueue } = loadSidepanelHelpers();

    expect(
      summarizeUploadQueue([
        { status: "uploading" },
        { status: "queued" },
        { status: "queued" },
        { status: "done" },
        { status: "error" },
      ])
    ).toEqual({
      active: 1,
      queued: 2,
      done: 1,
      failed: 1,
      total: 5,
    });
  });
});
