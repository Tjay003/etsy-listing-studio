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

import { OneShotGuide } from "@/components/one-shot-guide";
import { CatalogClientView } from "@/app/(app)/catalog/catalog-client";
import SettingsClient from "@/app/(app)/settings/settings-client";

const sampleProduct = {
  id: "prod-1",
  workspace_id: "ws-1",
  shop_profile_id: "shop-1",
  item_number: 1,
  itemNumberFormatted: "#001",
  source_kind: "aliexpress",
  source_url: "https://www.aliexpress.com/item/123.html",
  source_key: "123",
  title: "Brass Desk Lamp",
  aliexpress_price: "$12.50",
  quotation_price: null,
  status: "draft",
  trashed_at: null,
  edited_photos_ready: false,
  reference_image_id: null,
  imageCounts: { main: 2, variation: 1, description: 3 },
  thumbnailUrl: null,
  created_at: "2026-12-03T00:00:00Z",
  updated_at: "2026-12-03T00:00:00Z",
} as never;

const sampleWorkspace = {
  id: "ws-1",
  name: "Test Studio",
  owner_id: "user-1",
  copywriting_mode: "cli_queue" as const,
  created_at: "2026-12-03T00:00:00Z",
};

describe("OneShotGuide", () => {
  it("renders accessible Cloud tab active by default when defaultMode='cloud' and scenesEnabled=true", () => {
    const html = renderToStaticMarkup(
      React.createElement(OneShotGuide, {
        surface: "catalog",
        defaultMode: "cloud",
        scenesEnabled: true,
        onDismiss: () => {},
      }),
    );

    expect(html).toContain('data-testid="oneshot-guide"');
    expect(html).toContain('role="tablist"');
    expect(html).not.toContain("aria-controls=");
    expect(html).toContain('<ol role="list"');

    // Cloud tab selected, Cloud Prompts & Flow tabs unselected
    expect(html).toMatch(/id="[^"]*cloud-tab"[^>]*aria-selected="true"/);
    expect(html).toMatch(/id="[^"]*cloud-prompts-tab"[^>]*aria-selected="false"/);
    expect(html).toMatch(/id="[^"]*flow-tab"[^>]*aria-selected="false"/);

    // Cloud panel visible (no hidden attr), Cloud Prompts & Flow panels hidden
    const panels = html.match(/role="tabpanel"[^>]*>/g) ?? [];
    expect(panels).toHaveLength(3);
    expect(panels[0]).not.toContain("hidden");
    expect(panels[1]).toContain("hidden");
    expect(panels[2]).toContain("hidden");
  });

  it("selects cloud-prompts-tab when defaultMode='cloud-prompts' and scenesEnabled=false", () => {
    const html = renderToStaticMarkup(
      React.createElement(OneShotGuide, {
        surface: "catalog",
        defaultMode: "cloud-prompts",
        scenesEnabled: false,
        cloudCopyEnabled: true,
      }),
    );

    expect(html).toMatch(/id="[^"]*cloud-prompts-tab"[^>]*aria-selected="true"/);
    expect(html).toMatch(/id="[^"]*flow-tab"[^>]*aria-selected="false"/);
  });

  it("activates $0 Free Flow when defaultMode='flow' or scenesEnabled=false and links to worker tutorial", () => {
    const catalogHtml = renderToStaticMarkup(
      React.createElement(OneShotGuide, {
        surface: "catalog",
        defaultMode: "cloud",
        scenesEnabled: false,
      }),
    );
    expect(catalogHtml).toMatch(/id="[^"]*flow-tab"[^>]*aria-selected="true"/);
    expect(catalogHtml).toContain('href="/settings#worker-tutorial"');

    const settingsHtml = renderToStaticMarkup(
      React.createElement(OneShotGuide, {
        surface: "settings",
        defaultMode: "flow",
        scenesEnabled: true,
      }),
    );
    expect(settingsHtml).toMatch(/id="[^"]*flow-tab"[^>]*aria-selected="true"/);
    expect(settingsHtml).toContain('href="#worker-tutorial"');
  });
});

describe("CatalogClientView zero-selection One-Shot discoverability", () => {
  it("renders the guide, header toggle, and One-Shot toolbar with 0 rows selected ($0 Flow)", () => {
    const html = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: "shop-1",
        nextItemNumber: 2,
        products: [sampleProduct],
        pipelineCounts: { draft: 1 },
        currentStatus: "all",
        initialSearch: "",
        scenesEnabled: true,
        copywritingMode: "cli_queue",
        copyStatusMap: {},
      }),
    );

    expect(html).toContain('data-testid="catalog-oneshot-guide-toggle"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-testid="oneshot-guide"');
    expect(html).toContain('data-testid="catalog-oneshot-toolbar"');
    expect(html).toContain("1 ready to one-shot");
    expect(html).toContain("One-Shot 1 Unbuilt ($0)");
  });

  it("defaults to Cloud One-Shot CTA when copywritingMode='direct_api' and scenesEnabled=true", () => {
    const html = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: "shop-1",
        nextItemNumber: 2,
        products: [sampleProduct],
        pipelineCounts: { draft: 1 },
        currentStatus: "all",
        initialSearch: "",
        scenesEnabled: true,
        copywritingMode: "direct_api",
        copyStatusMap: {},
      }),
    );

    expect(html).toContain("Cloud Prompts");
    expect(html).toContain("One-Shot 1 Unbuilt (Cloud)");
  });

  it("defaults to Cloud Prompts CTA when copywritingMode='direct_api', scenesEnabled=false, and cloudCopyEnabled=true", () => {
    const html = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: "shop-1",
        nextItemNumber: 2,
        products: [sampleProduct],
        pipelineCounts: { draft: 1 },
        currentStatus: "all",
        initialSearch: "",
        scenesEnabled: false,
        cloudCopyEnabled: true,
        copywritingMode: "direct_api",
        copyStatusMap: {},
      } as never),
    );

    expect(html).toContain("Cloud Prompts");
    expect(html).toContain("One-Shot 1 Unbuilt (Cloud Prompts)");
    expect(html).toContain("Flow ZIP (Select rows)");
  });
});

describe("SettingsClient One-Shot Guide integration", () => {
  it("renders settings-oneshot-guide with links to /catalog and #worker-tutorial", () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsClient, {
        userEmail: "operator@example.com",
        workspace: sampleWorkspace,
        profile: null,
        initialTokens: [],
        discordInviteUrl: null,
        creditBalance: 0,
        billingEnabled: false,
        scenesEnabled: true,
      }),
    );

    expect(html).toContain('data-testid="settings-oneshot-guide"');
    expect(html).toContain('href="/catalog"');
    expect(html).toContain('href="#worker-tutorial"');
  });
});
