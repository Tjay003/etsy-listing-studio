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

import {
  CopyToShopModal,
  CopyToShopSummaryBanner,
  computeCopyToShopEstimate,
  executeCopyToShop,
  formatCopySummaryText,
  type CopyToShopSummary,
} from "@/components/copy-to-shop-modal";
import { CatalogClientView } from "@/app/(app)/catalog/catalog-client";
import { StudioView } from "@/app/(app)/studio/[productId]/studio-view";
import { StorageFullNotice } from "@/components/storage-full-notice";

const SHOP_A = { id: "shop-a", shop_name: "Shop Alpha" };
const SHOP_B = { id: "shop-b", shop_name: "Shop Beta" };
const SHOP_C = { id: "shop-c", shop_name: "Shop Gamma" };

const SAMPLE_PRODUCTS = [
  { id: "prod-1", title: "Brass Desk Lamp", itemNumberFormatted: "#001" },
  { id: "prod-2", title: "Ceramic Vase", itemNumberFormatted: "#002" },
];

const CATALOG_PRODUCT = {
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
  status: "draft",
  trashed_at: null,
  edited_photos_ready: false,
  reference_image_id: null,
  imageCounts: { main: 2, variation: 1, description: 3 },
  thumbnailUrl: null,
  created_at: "2026-12-05T00:00:00Z",
  updated_at: "2026-12-05T00:00:00Z",
} as never;

describe("computeCopyToShopEstimate", () => {
  it("returns zero credits and enables both options in cli_queue mode", () => {
    const res = computeCopyToShopEstimate({
      productCount: 3,
      copywritingMode: "cli_queue",
      creditBalance: 0,
      copyCreditsPerProduct: 26,
      scenePromptCreditsPerProduct: 26,
      queueCopywriting: true,
      queueFlowPrompts: true,
    });

    expect(res).toEqual({
      perProductSelectedCredits: 0,
      totalEstimatedCredits: 0,
      copyTotalCredits: 0,
      flowPromptsTotalCredits: 0,
      canAffordCopywriting: true,
      canAffordFlowPrompts: true,
      canAffordSelected: true,
    });
  });

  it("computes cloud estimate and gates unaffordable auto-queue options in direct_api mode", () => {
    const noneAffordable = computeCopyToShopEstimate({
      productCount: 2,
      copywritingMode: "direct_api",
      creditBalance: 40,
      copyCreditsPerProduct: 26,
      scenePromptCreditsPerProduct: 24,
      queueCopywriting: false,
      queueFlowPrompts: false,
    });
    expect(noneAffordable.copyTotalCredits).toBe(52);
    expect(noneAffordable.flowPromptsTotalCredits).toBe(48);
    expect(noneAffordable.totalEstimatedCredits).toBe(0);
    expect(noneAffordable.canAffordCopywriting).toBe(false);
    expect(noneAffordable.canAffordFlowPrompts).toBe(false);
    expect(noneAffordable.canAffordSelected).toBe(true);

    // Balance covers one option (52) but not both combined (100)
    const copyCheckedOnly = computeCopyToShopEstimate({
      productCount: 2,
      copywritingMode: "direct_api",
      creditBalance: 60,
      copyCreditsPerProduct: 26,
      scenePromptCreditsPerProduct: 24,
      queueCopywriting: true,
      queueFlowPrompts: false,
    });
    expect(copyCheckedOnly.perProductSelectedCredits).toBe(26);
    expect(copyCheckedOnly.totalEstimatedCredits).toBe(52);
    expect(copyCheckedOnly.canAffordCopywriting).toBe(true);
    expect(copyCheckedOnly.canAffordFlowPrompts).toBe(false);
    expect(copyCheckedOnly.canAffordSelected).toBe(true);
  });
});

describe("formatCopySummaryText & CopyToShopSummaryBanner", () => {
  it("formats copied, skipped (noting Trash), and queued counts", () => {
    const summary: CopyToShopSummary = {
      targetShopProfileId: SHOP_B.id,
      targetShopName: SHOP_B.shop_name,
      copiedCount: 2,
      skippedCount: 1,
      skippedInTrashCount: 1,
      queuedCopywritingCount: 2,
      queuedFlowPromptsCount: 2,
      queueFailedCount: 0,
      copied: [],
      skipped: [],
    };

    const text = formatCopySummaryText(summary);
    expect(text).toContain("Copied 2 products to Shop Beta");
    expect(text).toContain("skipped 1 (1 in Trash)");
    expect(text).toContain("queued 4 jobs");

    const html = renderToStaticMarkup(
      React.createElement(CopyToShopSummaryBanner, {
        summary,
        onSwitchShop: () => {},
        onDismiss: () => {},
      })
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("Switch to Shop Beta →");
    expect(html).toContain("1 item is already in Shop Beta&#x27;s Trash");
  });
});

describe("CopyToShopModal UI states", () => {
  it("renders helpful single-shop empty state with link to Shop Profiles when only one shop exists", () => {
    const html = renderToStaticMarkup(
      React.createElement(CopyToShopModal, {
        open: true,
        onClose: () => {},
        workspaceId: "ws-1",
        currentShopId: SHOP_A.id,
        shopProfiles: [SHOP_A],
        products: SAMPLE_PRODUCTS,
        copywritingMode: "cli_queue",
        creditBalance: 100,
        copyCreditsPerProduct: 26,
        scenePromptCreditsPerProduct: 26,
        onCompleted: () => {},
      })
    );

    expect(html).toContain("only have one Shop Profile");
    expect(html).toMatch(
      /<a[^>]*href="\/shop-profiles"[^>]*>.*Create another Shop Profile.*<\/a>/s
    );
    expect(html).not.toContain("Queue Copywriting");
  });

  it("renders target shop picker and unchecked-by-default auto-queue checkboxes when other shops exist", () => {
    const html = renderToStaticMarkup(
      React.createElement(CopyToShopModal, {
        open: true,
        onClose: () => {},
        workspaceId: "ws-1",
        currentShopId: SHOP_A.id,
        shopProfiles: [SHOP_A, SHOP_B, SHOP_C],
        products: SAMPLE_PRODUCTS,
        copywritingMode: "cli_queue",
        creditBalance: 100,
        copyCreditsPerProduct: 26,
        scenePromptCreditsPerProduct: 26,
        onCompleted: () => {},
      })
    );

    expect(html).not.toContain(">Shop Alpha</option>");
    expect(html).toContain(">Shop Beta</option>");
    expect(html).toContain(">Shop Gamma</option>");
    expect(html).toContain("Queue Copywriting");
    expect(html).toContain("Queue Google Flow Prompt Pack");
    expect(html).not.toContain('checked=""');
    expect(html).toContain("Copy 2 Products");
  });

  it("disables unaffordable auto-queue checkboxes in direct_api mode while keeping free draft copy enabled", () => {
    const html = renderToStaticMarkup(
      React.createElement(CopyToShopModal, {
        open: true,
        onClose: () => {},
        workspaceId: "ws-1",
        currentShopId: SHOP_A.id,
        shopProfiles: [SHOP_A, SHOP_B],
        products: SAMPLE_PRODUCTS,
        copywritingMode: "direct_api",
        creditBalance: 10,
        copyCreditsPerProduct: 26,
        scenePromptCreditsPerProduct: 24,
        onCompleted: () => {},
      })
    );

    expect(html).toContain("Balance: 10 cr · Est: 0 cr");
    expect(html).toContain("~52 cr");
    expect(html).toContain("~48 cr");
    expect(html).toContain("Free draft copy is still available");

    const disabledCheckboxes = html.match(/<input[^>]*type="checkbox"[^>]*disabled=""/g) ?? [];
    expect(disabledCheckboxes).toHaveLength(2);

    const submitMatch = html.match(
      /<button[^>]*>(?:(?!<\/button>).)*Copy 2 Products<\/span><\/button>/s
    );
    expect(submitMatch).not.toBeNull();
    expect(submitMatch?.[0]).not.toContain('disabled=""');
  });
});

describe("executeCopyToShop network & auto-queue behavior", () => {
  it("returns storage_full outcome on HTTP 507 STORAGE_FULL and renders inline StorageFullNotice", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Storage full: 2.0 of 2 GB used.",
          code: "STORAGE_FULL",
          trashUrl: "/catalog?status=trashed",
        }),
        { status: 507, headers: { "Content-Type": "application/json" } }
      )
    );

    const outcome = await executeCopyToShop({
      workspaceId: "ws-1",
      targetShopProfileId: SHOP_B.id,
      sourceProductIds: ["prod-1"],
      copywritingMode: "cli_queue",
      queueCopywriting: true,
      queueFlowPrompts: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(outcome).toEqual({
      kind: "storage_full",
      message: "Storage full: 2.0 of 2 GB used.",
      trashUrl: "/catalog?status=trashed",
    });

    if (outcome.kind === "storage_full") {
      const noticeHtml = renderToStaticMarkup(
        React.createElement(StorageFullNotice, {
          message: outcome.message,
          trashUrl: outcome.trashUrl,
        })
      );
      expect(noticeHtml).toContain('role="alert"');
      expect(noticeHtml).toContain('href="/catalog?status=trashed"');
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stages draft copy only when auto-queue checkboxes are unchecked", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          targetShopProfileId: SHOP_B.id,
          targetShopName: SHOP_B.shop_name,
          copied: [
            {
              sourceProductId: "prod-1",
              targetProductId: "clone-1",
              title: "Brass Desk Lamp",
              itemNumber: 4,
              itemNumberFormatted: "#004",
              productGroupId: "grp-1",
            },
          ],
          skipped: [],
          copiedCount: 1,
          skippedCount: 0,
          skippedInTrashCount: 0,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const outcome = await executeCopyToShop({
      workspaceId: "ws-1",
      targetShopProfileId: SHOP_B.id,
      sourceProductIds: ["prod-1"],
      copywritingMode: "direct_api",
      queueCopywriting: false,
      queueFlowPrompts: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      kind: "completed",
      summary: {
        copiedCount: 1,
        queuedCopywritingCount: 0,
        queuedFlowPromptsCount: 0,
      },
    });
  });

  it("enqueues copywriting and Flow prompts with cli_queue payload", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, body });

      if (url.endsWith("/products/clone")) {
        return new Response(
          JSON.stringify({
            targetShopProfileId: SHOP_B.id,
            targetShopName: SHOP_B.shop_name,
            copied: [
              {
                sourceProductId: "prod-1",
                targetProductId: "clone-1",
                title: "Brass Desk Lamp",
                itemNumber: 1,
                itemNumberFormatted: "#001",
                productGroupId: "grp-1",
              },
            ],
            skipped: [
              {
                sourceProductId: "prod-2",
                title: "Ceramic Vase",
                targetProductId: "existing-2",
                reason: "in_trash",
                inTrash: true,
                targetStatus: "draft",
              },
            ],
            copiedCount: 1,
            skippedCount: 1,
            skippedInTrashCount: 1,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const outcome = await executeCopyToShop({
      workspaceId: "ws-1",
      targetShopProfileId: SHOP_B.id,
      sourceProductIds: ["prod-1", "prod-2"],
      copywritingMode: "cli_queue",
      queueCopywriting: true,
      queueFlowPrompts: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(calls).toEqual([
      {
        url: "/api/workspaces/ws-1/products/clone",
        body: {
          sourceProductIds: ["prod-1", "prod-2"],
          targetShopProfileId: SHOP_B.id,
        },
      },
      {
        url: "/api/workspaces/ws-1/jobs",
        body: { productId: "clone-1", kind: "copywriting.create" },
      },
      {
        url: "/api/workspaces/ws-1/products/clone-1/scene-prompts",
        body: {},
      },
    ]);
    expect(outcome).toMatchObject({
      kind: "completed",
      summary: {
        copiedCount: 1,
        skippedCount: 1,
        skippedInTrashCount: 1,
        queuedCopywritingCount: 1,
        queuedFlowPromptsCount: 1,
        queueFailedCount: 0,
      },
    });
  });

  it("enqueues Flow prompts with mode=cloud in direct_api mode", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, body });

      if (url.endsWith("/products/clone")) {
        return new Response(
          JSON.stringify({
            targetShopProfileId: SHOP_B.id,
            targetShopName: SHOP_B.shop_name,
            copied: [
              {
                sourceProductId: "prod-1",
                targetProductId: "clone-1",
                title: "Brass Desk Lamp",
                itemNumber: 1,
                itemNumberFormatted: "#001",
                productGroupId: "grp-1",
              },
            ],
            skipped: [],
            copiedCount: 1,
            skippedCount: 0,
            skippedInTrashCount: 0,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    await executeCopyToShop({
      workspaceId: "ws-1",
      targetShopProfileId: SHOP_B.id,
      sourceProductIds: ["prod-1"],
      copywritingMode: "direct_api",
      queueCopywriting: true,
      queueFlowPrompts: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(calls[1]).toEqual({
      url: "/api/workspaces/ws-1/jobs",
      body: { productId: "clone-1", kind: "copywriting.create" },
    });
    expect(calls[2]).toEqual({
      url: "/api/workspaces/ws-1/products/clone-1/scene-prompts",
      body: { mode: "cloud" },
    });
  });

  it("chunks >200 sourceProductIds into <=200 batches, aggregates counts, and aborts on STORAGE_FULL", async () => {
    const ids = Array.from({ length: 450 }, (_, i) => `prod-${i + 1}`);
    const batchSizes: number[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (url.endsWith("/products/clone")) {
        const chunk: string[] = body.sourceProductIds;
        batchSizes.push(chunk.length);
        const batchNum = batchSizes.length;
        return new Response(
          JSON.stringify({
            targetShopProfileId: SHOP_B.id,
            targetShopName: SHOP_B.shop_name,
            copied: chunk.slice(0, 1).map((id) => ({
              sourceProductId: id,
              targetProductId: `clone-${id}`,
              title: `Item ${id}`,
              itemNumber: batchNum,
              itemNumberFormatted: `#00${batchNum}`,
              productGroupId: `grp-${batchNum}`,
            })),
            skipped:
              batchNum === 2
                ? [
                    {
                      sourceProductId: chunk[1],
                      title: "Trashed",
                      targetProductId: "existing-trash",
                      reason: "in_trash",
                      inTrash: true,
                      targetStatus: "draft",
                    },
                  ]
                : [],
            copiedCount: chunk.length - (batchNum === 2 ? 1 : 0),
            skippedCount: batchNum === 2 ? 1 : 0,
            skippedInTrashCount: batchNum === 2 ? 1 : 0,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const outcome = await executeCopyToShop({
      workspaceId: "ws-1",
      targetShopProfileId: SHOP_B.id,
      sourceProductIds: ids,
      copywritingMode: "cli_queue",
      queueCopywriting: false,
      queueFlowPrompts: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(batchSizes).toEqual([200, 200, 50]);
    expect(outcome).toMatchObject({
      kind: "completed",
      summary: {
        targetShopProfileId: SHOP_B.id,
        targetShopName: SHOP_B.shop_name,
        copiedCount: 449,
        skippedCount: 1,
        skippedInTrashCount: 1,
      },
    });
    if (outcome.kind === "completed") {
      expect(outcome.summary.copied).toHaveLength(3);
      expect(outcome.summary.skipped).toHaveLength(1);
    }

    // Immediate abort on STORAGE_FULL in batch 2 (does not call batch 3 or job endpoints)
    let abortCalls = 0;
    const abortFetch = vi.fn(async () => {
      abortCalls += 1;
      if (abortCalls === 2) {
        return new Response(
          JSON.stringify({ error: "Storage full", code: "STORAGE_FULL" }),
          { status: 507 }
        );
      }
      return new Response(
        JSON.stringify({
          targetShopProfileId: SHOP_B.id,
          targetShopName: SHOP_B.shop_name,
          copied: [
            {
              sourceProductId: "prod-1",
              targetProductId: "clone-1",
              title: "Item 1",
              itemNumber: 1,
              itemNumberFormatted: "#001",
              productGroupId: "grp-1",
            },
          ],
          skipped: [],
          copiedCount: 1,
          skippedCount: 0,
          skippedInTrashCount: 0,
        }),
        { status: 200 }
      );
    });

    const abortOutcome = await executeCopyToShop({
      workspaceId: "ws-1",
      targetShopProfileId: SHOP_B.id,
      sourceProductIds: ids,
      copywritingMode: "cli_queue",
      queueCopywriting: true,
      queueFlowPrompts: true,
      fetchImpl: abortFetch as unknown as typeof fetch,
    });

    expect(abortCalls).toBe(2);
    expect(abortOutcome.kind).toBe("storage_full");
  });
});

describe("Catalog & Studio Copy to Shop wiring", () => {
  it("shows Copy to Shop... on active Catalog tab and hides it on Trash tab", () => {
    const activeHtml = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: SHOP_A.id,
        shopProfiles: [SHOP_A],
        nextItemNumber: 2,
        products: [CATALOG_PRODUCT],
        pipelineCounts: { draft: 1, trashed: 1 },
        currentStatus: "all",
        initialSearch: "",
      })
    );
    expect(activeHtml).toContain("Copy to Shop...");

    const trashedProduct = {
      ...(CATALOG_PRODUCT as Record<string, unknown>),
      id: "prod-trash",
      trashed_at: "2026-12-05T00:00:00Z",
    } as never;
    const trashHtml = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: SHOP_A.id,
        shopProfiles: [SHOP_A, SHOP_B],
        nextItemNumber: 2,
        products: [trashedProduct],
        pipelineCounts: { trashed: 1 },
        currentStatus: "trashed",
        initialSearch: "",
      })
    );
    expect(trashHtml).not.toContain("Copy to Shop...");
  });

  it("renders Copy to Shop... shortcut in Studio header", () => {
    const studioHtml = renderToStaticMarkup(
      React.createElement(StudioView, {
        workspaceId: "ws-1",
        copywritingMode: "cli_queue",
        product: {
          id: "prod-1",
          item_number: 1,
          title: "Brass Desk Lamp",
          shop_profile_id: SHOP_A.id,
          reference_image_id: null,
          sizing_image_ids: [],
          edited_photos_ready: false,
        },
        images: [],
        drafts: [],
        variants: [],
        shopProfile: SHOP_A,
        shopProfiles: [SHOP_A, SHOP_B],
        creditBalance: 100,
        copyCreditsPerProduct: 26,
        scenePromptCreditsPerProduct: 26,
      })
    );

    expect(studioHtml).toContain("Copy to Shop...");
  });

  it("reports per-product progress via onProgress in executeCopyToShop", async () => {
    const events: Array<{ phase: string; completed: number; total: number; copiedCount: number }> = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { sourceProductIds: string[] };
      const id = body.sourceProductIds[0];
      return new Response(
        JSON.stringify({
          targetShopProfileId: SHOP_B.id,
          targetShopName: SHOP_B.shop_name,
          copied: [
            {
              sourceProductId: id,
              targetProductId: `clone-${id}`,
              title: `Item ${id}`,
              itemNumber: 1,
              itemNumberFormatted: "#001",
              productGroupId: `grp-${id}`,
            },
          ],
          skipped: [],
          copiedCount: 1,
          skippedCount: 0,
          skippedInTrashCount: 0,
        }),
        { status: 200 }
      );
    });

    await executeCopyToShop({
      workspaceId: "ws-1",
      targetShopProfileId: SHOP_B.id,
      sourceProductIds: ["prod-1", "prod-2"],
      copywritingMode: "cli_queue",
      queueCopywriting: false,
      queueFlowPrompts: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
      onProgress: (p) =>
        events.push({
          phase: p.phase,
          completed: p.completed,
          total: p.total,
          copiedCount: p.copiedCount,
        }),
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(events).toEqual([
      { phase: "copying", completed: 0, total: 2, copiedCount: 0 },
      { phase: "copying", completed: 1, total: 2, copiedCount: 1 },
      { phase: "copying", completed: 1, total: 2, copiedCount: 1 },
      { phase: "copying", completed: 2, total: 2, copiedCount: 2 },
    ]);
  });
});
