import { afterEach, describe, expect, it, vi } from "vitest";
import {
  runCloudAutoBuildForProduct,
  type CloudAutoBuildProgress,
} from "@/lib/cloud-auto-build";

const samplePack = {
  id: "pack-1",
  workspace_id: "ws-1",
  product_id: "prod-1",
  job_id: "job-prompts-1",
  analysis: {
    productType: "Brass Desk Lamp",
    scaleAndSetting: "Compact desk accent",
    rationale: "Grounded on warm oak.",
  },
  flow_prompt: "Generate 4 Etsy scenes.",
  flow_reference_image_id: "img-1",
  prompts: [
    {
      id: "hero",
      label: "Hero Shot",
      prompt: "Warm desk scene",
      referenceImageId: "img-1",
    },
    {
      id: "lifestyle",
      label: "Lifestyle",
      prompt: "Reading nook",
      referenceImageId: "img-1",
    },
  ],
  created_at: "2026-12-07T00:00:00Z",
  updated_at: "2026-12-07T00:00:00Z",
};

describe("runCloudAutoBuildForProduct", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs Cloud Copy then Cloud Scene Prompts sequentially and skips /scenes when skipImages=true", async () => {
    const callOrder: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        callOrder.push(url);
        if (url.endsWith("/jobs")) {
          return new Response(
            JSON.stringify({ ok: true, job: { id: "job-copy-1" } }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.endsWith("/scene-prompts")) {
          return new Response(
            JSON.stringify({ ok: true, pack: samplePack, creditsDeducted: 2 }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

    const events: CloudAutoBuildProgress[] = [];
    const result = await runCloudAutoBuildForProduct({
      workspaceId: "ws-1",
      productId: "prod-1",
      skipImages: true,
      onProgress: (p) => events.push(p),
    });

    expect(callOrder).toEqual([
      "/api/workspaces/ws-1/jobs",
      "/api/workspaces/ws-1/products/prod-1/scene-prompts",
    ]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(events.map((e) => e.step)).toEqual(["copy", "prompts", "done"]);
    expect(events[0]?.message).toContain("1/2");
    expect(events[1]?.message).toContain("2/2");
    expect(result).toEqual({
      pack: samplePack,
      variants: [],
      failedCount: 0,
      errors: [],
      creditsDeducted: 2,
    });
  });

  it("skips /jobs when skipImages=true and skipCopyIfDraftExists=true", async () => {
    const callOrder: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      callOrder.push(url);
      return new Response(
        JSON.stringify({ ok: true, pack: samplePack, creditsDeducted: 2 }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const events: CloudAutoBuildProgress[] = [];
    await runCloudAutoBuildForProduct({
      workspaceId: "ws-1",
      productId: "prod-1",
      skipImages: true,
      skipCopyIfDraftExists: true,
      onProgress: (p) => events.push(p),
    });

    expect(callOrder).toEqual([
      "/api/workspaces/ws-1/products/prod-1/scene-prompts",
    ]);
    expect(events.map((e) => e.step)).toEqual(["prompts", "done"]);
    expect(events[0]?.message).toContain("1/1");
  });

  it("runs all 3 steps including /scenes when skipImages is omitted", async () => {
    const callOrder: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      callOrder.push(url);
      if (url.endsWith("/jobs")) {
        return new Response(JSON.stringify({ ok: true, job: { id: "j1" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/scene-prompts")) {
        return new Response(
          JSON.stringify({ ok: true, pack: samplePack, creditsDeducted: 2 }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/scenes")) {
        return new Response(
          JSON.stringify({
            ok: true,
            variants: [{ id: "var-1" }],
            creditsDeducted: 41,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const result = await runCloudAutoBuildForProduct({
      workspaceId: "ws-1",
      productId: "prod-1",
    });

    expect(callOrder).toEqual([
      "/api/workspaces/ws-1/jobs",
      "/api/workspaces/ws-1/products/prod-1/scene-prompts",
      "/api/workspaces/ws-1/products/prod-1/scenes",
      "/api/workspaces/ws-1/products/prod-1/scenes",
    ]);
    expect(result.variants).toHaveLength(2);
    expect(result.failedCount).toBe(0);
    expect(result.creditsDeducted).toBe(84);
  });
});
