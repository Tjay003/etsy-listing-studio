import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Next.js uses automatic JSX runtime while Vitest transforms TSX to React.createElement
(globalThis as { React?: typeof React }).React = React;

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import { CatalogClientView } from "@/app/(app)/catalog/catalog-client";

const CATALOG_SOURCE = readFileSync(
  join(
    __dirname,
    "..",
    "..",
    "src",
    "app",
    "(app)",
    "catalog",
    "catalog-client.tsx"
  ),
  "utf8"
);

const BASE_PRODUCT = {
  id: "prod-1",
  workspace_id: "ws-1",
  shop_profile_id: "shop-a",
  item_number: 1,
  itemNumberFormatted: "#001",
  source_kind: "aliexpress",
  source_url: "https://www.aliexpress.com/item/1.html",
  source_key: "1",
  title: "Brass Desk Lamp",
  aliexpress_price: "$12.50",
  quotation_price: null,
  custom_listing_price: null,
  status: "draft",
  trashed_at: null,
  edited_photos_ready: false,
  reference_image_id: null,
  imageCounts: { main: 1, variation: 0, description: 0 },
  thumbnailUrl: null,
  created_at: "2026-12-05T00:00:00Z",
  updated_at: "2026-12-05T00:00:00Z",
} as never;

const SECOND_PRODUCT = {
  ...(BASE_PRODUCT as Record<string, unknown>),
  id: "prod-2",
  item_number: 2,
  itemNumberFormatted: "#002",
  title: "Ceramic Mug",
} as never;

const TRASHED_PRODUCT = {
  ...(BASE_PRODUCT as Record<string, unknown>),
  id: "prod-3",
  item_number: 3,
  itemNumberFormatted: "#003",
  title: "Trashed Vase",
  trashed_at: "2026-12-06T00:00:00Z",
} as never;

function renderCatalog(overrides: Partial<React.ComponentProps<typeof CatalogClientView>> = {}) {
  return renderToStaticMarkup(
    React.createElement(CatalogClientView, {
      workspaceId: "ws-1",
      shopProfileId: "shop-a",
      shopProfiles: [{ id: "shop-a", shop_name: "Shop Alpha" }],
      nextItemNumber: 4,
      products: [BASE_PRODUCT, SECOND_PRODUCT],
      pipelineCounts: { draft: 2, trashed: 1 },
      currentStatus: "all",
      initialSearch: "",
      ...overrides,
    })
  );
}

describe("Catalog calm UI regression fixes", () => {
  it("uses bg-live token class and zero bg-live-dot occurrences", () => {
    expect(CATALOG_SOURCE).toContain('"bg-live"');
    expect(CATALOG_SOURCE).not.toContain("bg-live-dot");
  });

  it("renders catalog-product-card with data-product-id for each product", () => {
    const html = renderCatalog();

    expect(html).toContain('data-testid="catalog-product-card"');
    expect(html).toContain('data-product-id="prod-1"');
    expect(html).toContain('data-product-id="prod-2"');
  });

  it("renders status filter strip with role=group and aria-pressed buttons", () => {
    const html = renderCatalog({ currentStatus: "draft" });

    expect(html).toMatch(
      /role="group"[^>]*aria-label="Filter products by status"|aria-label="Filter products by status"[^>]*role="group"/
    );
    expect(html).toMatch(
      /<button[^>]*aria-pressed="true"[^>]*><span>Draft<\/span>/
    );
    expect(html).toMatch(
      /<button[^>]*aria-pressed="false"[^>]*><span>All<\/span>/
    );
    expect(html).toMatch(
      /<button[^>]*aria-pressed="false"[^>]*><span>Trash<\/span>/
    );
  });

  it("exposes checkbox ARIA attributes on catalog-select-all-btn", () => {
    const html = renderCatalog();
    const selectAllTag = html.match(
      /<button[^>]*data-testid="catalog-select-all-btn"[^>]*>/
    )?.[0];

    expect(selectAllTag).toBeDefined();
    expect(selectAllTag).toContain('role="checkbox"');
    expect(selectAllTag).toContain('aria-label="Select all products"');
    expect(selectAllTag).toContain('aria-checked="false"');
    expect(html).toContain("Select all (2)");
  });

  it("shows catalog-reset-built-btn when built records exist on non-trashed views", () => {
    const builtWithDraft = renderCatalog({
      copyStatusMap: {
        "prod-1": {
          latestDraft: { version: 1, review_status: "pending" },
          latestJob: null,
        },
      },
    });
    expect(builtWithDraft).toContain('data-testid="catalog-reset-built-btn"');

    const unbuilt = renderCatalog({
      copyStatusMap: {
        "prod-1": { latestDraft: null, latestJob: null },
      },
    });
    expect(unbuilt).not.toContain('data-testid="catalog-reset-built-btn"');

    const trashed = renderCatalog({
      products: [TRASHED_PRODUCT],
      currentStatus: "trashed",
      copyStatusMap: {
        "prod-3": {
          latestDraft: { version: 1, review_status: "approved" },
          latestJob: null,
        },
      },
    });
    expect(trashed).not.toContain('data-testid="catalog-reset-built-btn"');
  });
});
