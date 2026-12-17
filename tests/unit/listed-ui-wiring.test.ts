import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Next.js uses automatic JSX runtime while Vitest transforms TSX to React.createElement
(globalThis as { React?: typeof React }).React = React;

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import { SelectCheckbox } from "@/components/select-checkbox";
import { CatalogClientView } from "@/app/(app)/catalog/catalog-client";
import { StudioView } from "@/app/(app)/studio/[productId]/studio-view";
import { resolveStatusAfterDraftApproval } from "@/lib/domain/listed-status";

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
  status: "published",
  trashed_at: null,
  edited_photos_ready: false,
  reference_image_id: null,
  imageCounts: { main: 2, variation: 1, description: 3 },
  thumbnailUrl: null,
  created_at: "2026-12-05T00:00:00Z",
  updated_at: "2026-12-05T00:00:00Z",
} as never;

const DRAFT_PRODUCT = {
  ...(BASE_PRODUCT as Record<string, unknown>),
  id: "prod-2",
  item_number: 2,
  itemNumberFormatted: "#002",
  title: "Ceramic Mug",
  status: "draft",
} as never;

const TRASHED_PRODUCT = {
  ...(BASE_PRODUCT as Record<string, unknown>),
  id: "prod-3",
  item_number: 3,
  itemNumberFormatted: "#003",
  title: "Trashed Vase",
  status: "published",
  trashed_at: "2026-12-06T00:00:00Z",
} as never;

describe("Listed status UI wiring", () => {
  it("renders disabled attribute on SelectCheckbox when disabled", () => {
    const html = renderToStaticMarkup(
      React.createElement(SelectCheckbox, {
        checked: true,
        disabled: true,
        label: "Mark #001 listed",
        onToggle: () => {},
      })
    );
    expect(html).toContain('aria-label="Mark #001 listed"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("disabled");
  });

  it("renders Catalog LISTED column and distinct Mark #NNN listed checkboxes", () => {
    const html = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: "shop-a",
        shopProfiles: [{ id: "shop-a", shop_name: "Shop Alpha" }],
        nextItemNumber: 4,
        products: [BASE_PRODUCT, DRAFT_PRODUCT],
        pipelineCounts: { published: 1, draft: 1 },
        currentStatus: "all",
        initialSearch: "",
      })
    );

    expect(html).toContain(">LISTED<");
    expect(html).toContain('aria-label="Select #001"');
    expect(html).toContain('aria-label="Mark #001 listed"');
    expect(html).toContain('aria-label="Mark #002 listed"');
    expect(html).toContain('aria-label="Mark #001 listed"');
    expect(html).toMatch(
      /aria-checked="true"[^>]*aria-label="Mark #001 listed"/
    );
    expect(html).toMatch(
      /aria-checked="false"[^>]*aria-label="Mark #002 listed"/
    );
  });

  it("disables Listed checkbox for trashed products in Catalog", () => {
    const trashHtml = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: "shop-a",
        shopProfiles: [{ id: "shop-a", shop_name: "Shop Alpha" }],
        nextItemNumber: 4,
        products: [TRASHED_PRODUCT],
        pipelineCounts: { trashed: 1 },
        currentStatus: "trashed",
        initialSearch: "",
      })
    );

    expect(trashHtml).toMatch(
      /aria-label="Mark #003 listed"[^>]*disabled|disabled=""[^>]*aria-label="Mark #003 listed"/
    );
  });

  it("renders Listed on Etsy toggle in Studio header with aria-pressed and token classes", () => {
    const listedHtml = renderToStaticMarkup(
      React.createElement(StudioView, {
        workspaceId: "ws-1",
        copywritingMode: "cli_queue",
        product: {
          id: "prod-1",
          item_number: 1,
          title: "Brass Desk Lamp",
          status: "published",
          shop_profile_id: "shop-a",
          reference_image_id: null,
          sizing_image_ids: [],
          edited_photos_ready: false,
        },
        images: [],
        drafts: [],
        variants: [],
        shopProfile: { id: "shop-a", shop_name: "Shop Alpha" },
        shopProfiles: [{ id: "shop-a", shop_name: "Shop Alpha" }],
      })
    );
    expect(listedHtml).toContain("Listed on Etsy");
    expect(listedHtml).toContain('aria-pressed="true"');
    expect(listedHtml).toContain("bg-ok-bg text-ok-fg border-line");

    const draftHtml = renderToStaticMarkup(
      React.createElement(StudioView, {
        workspaceId: "ws-1",
        copywritingMode: "cli_queue",
        product: {
          id: "prod-2",
          item_number: 2,
          title: "Ceramic Mug",
          status: "draft",
          shop_profile_id: "shop-a",
          reference_image_id: null,
          sizing_image_ids: [],
          edited_photos_ready: false,
        },
        images: [],
        drafts: [],
        variants: [],
        shopProfile: { id: "shop-a", shop_name: "Shop Alpha" },
        shopProfiles: [{ id: "shop-a", shop_name: "Shop Alpha" }],
      })
    );
    expect(draftHtml).toContain("Listed on Etsy");
    expect(draftHtml).toContain('aria-pressed="false"');
    expect(draftHtml).toContain("bg-card text-ink border-line hover:bg-bg-2");
  });

  it("preserves published status when approving a draft on an already listed product", () => {
    expect(resolveStatusAfterDraftApproval("published")).toBe("published");
    expect(resolveStatusAfterDraftApproval("draft")).toBe("approved");
    expect(resolveStatusAfterDraftApproval("approved")).toBe("approved");
    expect(resolveStatusAfterDraftApproval(null)).toBe("approved");
  });
});
