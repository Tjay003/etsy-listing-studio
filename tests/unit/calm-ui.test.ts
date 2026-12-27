import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: typeof React }).React = React;

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/catalog",
}));

import NavLinks from "@/app/(app)/_components/nav-links";
import { CatalogClientView } from "@/app/(app)/catalog/catalog-client";
import { StudioView } from "@/app/(app)/studio/[productId]/studio-view";

const SAMPLE_PRODUCT = {
  id: "prod-1",
  workspace_id: "ws-1",
  shop_profile_id: "shop-a",
  item_number: 1,
  itemNumberFormatted: "#001",
  source_kind: "aliexpress",
  source_url: "https://www.aliexpress.com/item/1.html",
  source_key: "1",
  title: "Solid Teak Bedside Table",
  aliexpress_price: "$42.00",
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

describe("Calm Split Notebook UI", () => {
  it("renders numbered Daily Work navigation steps and collapsible Setup toggle", () => {
    const html = renderToStaticMarkup(React.createElement(NavLinks));

    expect(html).toContain("1. Add Products");
    expect(html).toContain("My Products");
    expect(html).toContain("3. Listing Notebook");
    expect(html).toContain("4. Export &amp; Sheets");
    expect(html).toContain('data-testid="nav-toggle-setup"');
    expect(html).toContain("Show Setup Tabs");
  });

  it("renders always-visible Select all button in Catalog", () => {
    const html = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: "shop-a",
        shopProfiles: [{ id: "shop-a", shop_name: "Taru Home" }],
        nextItemNumber: 2,
        products: [SAMPLE_PRODUCT],
        pipelineCounts: { draft: 1 },
        currentStatus: "all",
        initialSearch: "",
      })
    );

    expect(html).toContain("My Products");
    expect(html).toContain('data-testid="catalog-select-all-btn"');
    expect(html).toContain('data-testid="catalog-generate-mode-trigger"');
    expect(html).toContain("Select all (1)");
  });

  it("renders Expand Focus View button in Studio header", () => {
    const html = renderToStaticMarkup(
      React.createElement(StudioView, {
        workspaceId: "ws-1",
        copywritingMode: "cli_queue",
        product: {
          id: "prod-1",
          item_number: 1,
          title: "Solid Teak Bedside Table",
          status: "draft",
          shop_profile_id: "shop-a",
          reference_image_id: null,
          sizing_image_ids: [],
          edited_photos_ready: false,
        },
        images: [],
        drafts: [],
        variants: [],
        shopProfile: { id: "shop-a", shop_name: "Taru Home" },
        shopProfiles: [{ id: "shop-a", shop_name: "Taru Home" }],
      })
    );

    expect(html).toContain('data-testid="studio-expand-focus-btn"');
    expect(html).toContain("Expand Focus View");
  });
});
