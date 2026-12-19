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

import { BatchQueueModal } from "@/components/studio/batch-queue-modal";
import { CatalogClientView } from "@/app/(app)/catalog/catalog-client";
import { CatalogActivityToast } from "@/components/activity-toast";

const productOne = {
  id: "prod-1",
  workspace_id: "ws-1",
  shop_profile_id: "shop-1",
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

const productTwo = {
  ...(productOne as Record<string, unknown>),
  id: "prod-2",
  item_number: 2,
  itemNumberFormatted: "#002",
  title: "Leather Moto Boots",
} as never;

describe("BatchQueueModal live Cloud Auto-Build tracking", () => {
  it("renders live SCENES tracks for processing and queued Cloud One-Shot products", () => {
    const html = renderToStaticMarkup(
      React.createElement(BatchQueueModal, {
        open: true,
        onClose: () => {},
        jobs: [],
        products: [productOne, productTwo],
        onInspectProduct: () => {},
        cloudAutoBuildByProduct: {
          "prod-1": {
            productId: "prod-1",
            status: "processing",
            step: "images",
            completedImages: 2,
            totalImages: 4,
            progressPercent: 68,
            message: "3/3 Rendering & cleaning 2/4 images...",
            updatedAt: 2000,
          },
          "prod-2": {
            productId: "prod-2",
            status: "queued",
            step: "queued",
            progressPercent: 0,
            message: "Queued in Cloud One-Shot batch",
            updatedAt: 1000,
          },
        },
      } as never),
    );

    expect(html).toContain("SCENES");
    expect(html).toContain("#001");
    expect(html).toContain("#002");
    expect(html).toContain("Running 68%");
    expect(html).toContain("3/3 Rendering &amp; cleaning 2/4 images...");
    expect(html).toContain("Queued");
    expect(html).toContain("2 active job(s)");
  });

  it("surfaces failed Cloud One-Shot scene render details", () => {
    const html = renderToStaticMarkup(
      React.createElement(BatchQueueModal, {
        open: true,
        onClose: () => {},
        jobs: [],
        products: [productOne],
        onInspectProduct: () => {},
        cloudAutoBuildByProduct: {
          "prod-1": {
            productId: "prod-1",
            status: "failed",
            step: "error",
            progressPercent: 100,
            message: "Cloud Auto-Build failed",
            error: "Saved 2/4 scenes — Insufficient credits",
            updatedAt: 2000,
          },
        },
      } as never),
    );

    expect(html).toContain("Failed");
    expect(html).toContain("Error: Saved 2/4 scenes — Insufficient credits");
  });

  it("renders custom FLOW PACK track label when provided", () => {
    const html = renderToStaticMarkup(
      React.createElement(BatchQueueModal, {
        open: true,
        onClose: () => {},
        jobs: [],
        products: [productOne],
        onInspectProduct: () => {},
        cloudAutoBuildByProduct: {
          "prod-1": {
            productId: "prod-1",
            status: "completed",
            step: "done",
            trackLabel: "FLOW PACK",
            progressPercent: 100,
            message: "Copy + 4 Flow prompt(s) ready",
            updatedAt: 2000,
          },
        },
      } as never),
    );

    expect(html).toContain("FLOW PACK");
    expect(html).toContain("Copy + 4 Flow prompt(s) ready");
  });
});

describe("CatalogClientView Queue header badge", () => {
  it("counts both copywriting and active scene.prompts jobs from initialJobs", () => {
    const completedCopyJob = {
      id: "job-copy-1",
      workspace_id: "ws-1",
      product_id: "prod-1",
      kind: "copywriting.create",
      status: "completed",
      executor: "cli_queue",
      attempts: 1,
      instruction: null,
      target_fields: [],
      parent_draft_id: null,
      progress_stage: "completed",
      progress_percent: 100,
      progress_message: "Done",
      error: null,
      started_at: "2026-12-05T00:00:00Z",
      finished_at: "2026-12-05T00:01:00Z",
      created_at: "2026-12-05T00:00:00Z",
      updated_at: "2026-12-05T00:01:00Z",
    };
    const runningI2IJob = {
      ...completedCopyJob,
      id: "job-i2i-1",
      kind: "scene.prompts",
      status: "processing",
      progress_stage: "synthesis",
      progress_percent: 55,
      progress_message: "Planning 4 scene angles...",
      finished_at: null,
      created_at: "2026-12-05T00:00:05Z",
      updated_at: "2026-12-05T00:01:10Z",
    };

    const html = renderToStaticMarkup(
      React.createElement(CatalogClientView, {
        workspaceId: "ws-1",
        shopProfileId: "shop-1",
        nextItemNumber: 2,
        products: [productOne],
        pipelineCounts: { draft: 1 },
        currentStatus: "all",
        initialSearch: "",
        scenesEnabled: true,
        copywritingMode: "cli_queue",
        initialJobs: [completedCopyJob, runningI2IJob],
        copyStatusMap: {
          "prod-1": {
            latestDraft: { version: 1, review_status: "pending" },
            latestJob: completedCopyJob,
          },
        },
      } as never),
    );

    expect(html).toContain(">1/2<");
  });
});

describe("CatalogActivityToast bottom-right feedback", () => {
  it("renders ok toast with Undo action, polite status role, and mobile dock clearance", () => {
    const html = renderToStaticMarkup(
      React.createElement(CatalogActivityToast as never, {
        toast: {
          id: 1,
          tone: "ok",
          title: "Moved #002 to Trash",
          detail: "You can restore it anytime from Trash.",
          actionLabel: "Undo",
          onAction: () => {},
        },
        onDismiss: () => {},
      }),
    );

    expect(html).toContain('data-testid="catalog-activity-toast"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("bottom-24");
    expect(html).toContain("lg:bottom-6");
    expect(html).toContain("Moved #002 to Trash");
    expect(html).toContain("Undo");
  });

  it("renders error toast with alert role and progress toast with progressbar", () => {
    const errHtml = renderToStaticMarkup(
      React.createElement(CatalogActivityToast as never, {
        toast: {
          id: 2,
          tone: "error",
          title: "Cloud Auto-Build stopped",
          detail: "Insufficient credits",
        },
        onDismiss: () => {},
      }),
    );
    expect(errHtml).toContain('role="alert"');
    expect(errHtml).toContain('aria-live="assertive"');

    const progHtml = renderToStaticMarkup(
      React.createElement(CatalogActivityToast as never, {
        toast: {
          id: 3,
          tone: "progress",
          title: "Auto-building #001 (1/2)",
          detail: "3/3 Rendering & cleaning 2/4 images...",
          progressPercent: 68,
        },
        onDismiss: () => {},
      }),
    );
    expect(progHtml).toContain('aria-live="off"');
    expect(progHtml).toContain('role="progressbar"');
    expect(progHtml).toContain('aria-valuenow="68"');
  });

  it("renders Clear history button in BatchQueueModal only when finished jobs exist and onClearHistory is provided", () => {
    const withFinishedHtml = renderToStaticMarkup(
      React.createElement(BatchQueueModal, {
        open: true,
        onClose: () => {},
        jobs: [],
        products: [productOne],
        onInspectProduct: () => {},
        onClearHistory: () => {},
        cloudAutoBuildByProduct: {
          "prod-1": {
            productId: "prod-1",
            status: "completed",
            step: "done",
            progressPercent: 100,
            message: "Completed",
            updatedAt: 2000,
          },
        },
      } as never),
    );
    expect(withFinishedHtml).toContain("Clear history");

    const activeOnlyHtml = renderToStaticMarkup(
      React.createElement(BatchQueueModal, {
        open: true,
        onClose: () => {},
        jobs: [],
        products: [productOne],
        onInspectProduct: () => {},
        onClearHistory: () => {},
        cloudAutoBuildByProduct: {
          "prod-1": {
            productId: "prod-1",
            status: "processing",
            step: "copy",
            progressPercent: 30,
            message: "Running",
            updatedAt: 2000,
          },
        },
      } as never),
    );
    expect(activeOnlyHtml).not.toContain("Clear history");
  });

  it("renders Cancel all queued button only for queued DB jobs when onCancelAllQueued is provided", () => {
    const baseJob = {
      workspace_id: "ws-1",
      kind: "copywriting.create",
      executor: "cli_queue",
      attempts: 0,
      instruction: null,
      target_fields: [],
      parent_draft_id: null,
      progress_stage: "queued",
      progress_percent: 0,
      progress_message: "Queued",
      error: null,
      started_at: null,
      finished_at: null,
      created_at: "2026-12-05T00:00:00Z",
      updated_at: "2026-12-05T00:00:00Z",
    };

    const withQueuedJobsHtml = renderToStaticMarkup(
      React.createElement(BatchQueueModal, {
        open: true,
        onClose: () => {},
        jobs: [
          { ...baseJob, id: "j-1", product_id: "prod-1", status: "queued" },
          { ...baseJob, id: "j-2", product_id: "prod-2", status: "queued" },
          { ...baseJob, id: "j-3", product_id: "prod-1", kind: "scene.prompts", status: "processing" },
        ],
        products: [productOne, productTwo],
        onInspectProduct: () => {},
        onCancelAllQueued: () => {},
      } as never),
    );
    expect(withQueuedJobsHtml).toContain("Cancel all queued (2)");

    const noQueuedDbJobsHtml = renderToStaticMarkup(
      React.createElement(BatchQueueModal, {
        open: true,
        onClose: () => {},
        jobs: [
          { ...baseJob, id: "j-1", product_id: "prod-1", status: "processing" },
          { ...baseJob, id: "j-2", product_id: "prod-2", status: "completed" },
        ],
        products: [productOne, productTwo],
        onInspectProduct: () => {},
        onCancelAllQueued: () => {},
        cloudAutoBuildByProduct: {
          "prod-2": {
            productId: "prod-2",
            status: "queued",
            step: "queued",
            progressPercent: 0,
            message: "Queued in Cloud One-Shot batch",
            updatedAt: 1000,
          },
        },
      } as never),
    );
    expect(noQueuedDbJobsHtml).not.toContain("Cancel all queued");
  });
});
