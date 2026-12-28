import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

(globalThis as { React?: typeof React }).React = React;

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import { StudioView } from "@/app/(app)/studio/[productId]/studio-view";
import { SceneStudioPane } from "@/components/studio/scene-studio-pane";
import type { SceneVariantRecord } from "@/services/scene-generation-service";

const ROOT = join(__dirname, "..", "..");
const STUDIO_VIEW_PATH = join(
  ROOT,
  "src/app/(app)/studio/[productId]/studio-view.tsx"
);
const SCENE_STUDIO_PATH = join(
  ROOT,
  "src/components/studio/scene-studio-pane.tsx"
);

function makeVariant(overrides: Partial<SceneVariantRecord>): SceneVariantRecord {
  return {
    id: "var-1",
    product_id: "prod-1",
    workspace_id: "ws-1",
    source_image_id: null,
    provider: "openai-gpt-image",
    model_id: "gpt-image-1",
    preset_key: "marble_wood_hero",
    prompt: "Editorial lifestyle photo",
    strict_product_lock: true,
    r2_key: "scenes/var-1.jpg",
    public_url: "/api/storage/scenes/var-1.jpg",
    width: 1024,
    height: 1024,
    format: "jpeg",
    scrub_audit: {
      clean_verified: true,
      before_size_bytes: 12000,
      after_size_bytes: 10000,
      before_metadata_bytes: 2000,
      after_metadata_bytes: 0,
      input_format: "jpeg",
      output_format: "jpeg",
      width: 1024,
      height: 1024,
      detected_chunks: [],
      markers: [],
      method: "sharp-strip",
    },
    approved: true,
    position: 1,
    alt_text: null,
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

const APPROVED_VARIANTS: SceneVariantRecord[] = [
  makeVariant({ id: "var-1", position: 1, preset_key: "marble_wood_hero" }),
  makeVariant({
    id: "var-2",
    r2_key: "scenes/var-2.jpg",
    public_url: "/api/storage/scenes/var-2.jpg",
    position: 2,
    preset_key: "hand_held_lifestyle",
  }),
];

describe("Studio Layout D fixes", () => {
  it("renders Copywriter and GalleryOrderStrip side-by-side on initial render with approved scenes", () => {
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
        variants: APPROVED_VARIANTS,
        shopProfile: { id: "shop-a", shop_name: "Taru Home" },
        shopProfiles: [{ id: "shop-a", shop_name: "Taru Home" }],
      })
    );

    expect(html).toContain('aria-label="Vision copywriter"');
    expect(html).toContain('id="gallery-order-heading"');
    expect(html).toContain('aria-label="Move photo 2 earlier"');
    expect(html).toContain("Alt text");
    expect(html).toContain("Main photo");
    expect(html).toContain('aria-label="Scraped details"');
    expect(html).not.toContain('aria-label="More listing actions"');
  });

  it("mounts renderStudioWorkspace once inside a persistent studio-workspace-host", () => {
    const source = readFileSync(STUDIO_VIEW_PATH, "utf8");
    const callMatches = source.match(/\{renderStudioWorkspace\(\)\}/g) ?? [];

    expect(callMatches).toHaveLength(1);
    expect(source).toContain('key="studio-workspace-host"');
    expect(source).toContain('key="focus-modal-header"');
    expect(source).toContain("showGalleryOrderStrip={!hasGeneratedScenes}");
    expect(source).toContain("onBatchUploadNotice={setBatchUploadNotice}");
    expect(source).toContain("<CatalogActivityToast");
    expect(source).not.toContain("MoreHorizontal");
    expect(source).not.toMatch(/\b(?:window\.)?(?:alert|confirm)\(/);
  });

  it("omits GalleryOrderStrip in SceneStudioPane when showGalleryOrderStrip is false and renders it by default", () => {
    const product = {
      id: "prod-1",
      item_number: 1,
      title: "Solid Teak Bedside Table",
      reference_image_id: null,
      sizing_image_ids: [],
      edited_photos_ready: false,
      images: [],
    };

    const hiddenHtml = renderToStaticMarkup(
      React.createElement(SceneStudioPane, {
        workspaceId: "ws-1",
        product,
        initialVariants: APPROVED_VARIANTS,
        showGalleryOrderStrip: false,
      })
    );
    expect(hiddenHtml).not.toContain('id="gallery-order-heading"');

    const defaultHtml = renderToStaticMarkup(
      React.createElement(SceneStudioPane, {
        workspaceId: "ws-1",
        product,
        initialVariants: APPROVED_VARIANTS,
      })
    );
    expect(defaultHtml).toContain('id="gallery-order-heading"');
  });

  it("does not call onVariantsUpdated inside onSettled of uploadFilesOneByOne", () => {
    const source = readFileSync(SCENE_STUDIO_PATH, "utf8");
    const batchStart = source.indexOf("const handleBatchFiles =");
    const batchEnd = source.indexOf("const getImageUrl =", batchStart);
    expect(batchStart).toBeGreaterThan(-1);
    expect(batchEnd).toBeGreaterThan(batchStart);

    const batchBody = source.slice(batchStart, batchEnd);
    const onSettledStart = batchBody.indexOf("onSettled:");
    const uploadEnd = batchBody.indexOf("      );\n\n      const successMsg", onSettledStart);
    expect(onSettledStart).toBeGreaterThan(-1);
    expect(uploadEnd).toBeGreaterThan(onSettledStart);

    const onSettledBlock = batchBody.slice(onSettledStart, uploadEnd);
    const afterUploadBlock = batchBody.slice(uploadEnd);

    expect(onSettledBlock).not.toContain("onVariantsUpdated");
    expect(afterUploadBlock).toContain("onVariantsUpdated?.(merged)");
    expect(batchBody).toContain("onBatchUploadNotice?.(null)");
    expect(batchBody).toContain(
      "onBatchUploadNotice?.({ success: successMsg, error: errorMsg })"
    );
  });

  it("keeps updated Studio files free of native dialogs and unguarded raw color classes", () => {
    const studioSource = readFileSync(STUDIO_VIEW_PATH, "utf8");
    const sceneSource = readFileSync(SCENE_STUDIO_PATH, "utf8");

    for (const src of [studioSource, sceneSource]) {
      expect(src).not.toMatch(/(?:\bwindow\.(?:confirm|alert)\(|(?<![\w.$])(?:confirm|alert)\()/);
      expect(src).not.toMatch(/-\[#[0-9a-fA-F]{3,8}\]/);
    }
    expect(studioSource).not.toMatch(/["'`]#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})["'`]/);
  });
});
