import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { buildTileZoomGuidance } from "@/lib/copywriting/prompts";
import {
  buildBatchFlowAgentZip,
  buildPromptPackZip,
  buildScenePromptPackInstruction,
  parseScenePromptOutput,
  resolveTileToImageId,
  type PromptPackImageSource,
} from "@/services/scene-prompt-service";
import { buildFlowAgentBrief } from "@/lib/scene-flow-agent";
import {
  DEFAULT_SCENE_SLOTS,
  ETSY_6_SCENE_SLOTS,
  resolveEffectiveSceneSlots,
} from "@/lib/scene-blueprint";
import type { ScenePromptPackPayload } from "@/lib/domain/contracts";

const validOutput = {
  flowPrompt:
    "Keep the exact ceramic mug geometry, handle shape, and printed floral motif unchanged. Generate 4 distinct Etsy scenes: 1. Sunlit marble kitchen counter, 2. Cozy wooden coffee nook, 3. Morning reading desk, 4. Minimalist linen gift flatlay.",
  flowTileNumber: 2,
  prompts: [
    {
      id: "scene-1",
      label: "Hero Marble Counter",
      prompt: "Place the exact ceramic mug on a sunlit white marble countertop with soft shadows.",
      tileNumber: 1,
    },
    {
      id: "scene-2",
      label: "Warm Wood Nook",
      prompt: "Place the exact ceramic mug on a warm oak table beside a linen napkin.",
      tileNumber: 1,
    },
    {
      id: "scene-3",
      label: "Cozy Desk Setup",
      prompt: "Place the exact ceramic mug on a sunlit wooden desk next to a notebook.",
      tileNumber: 2,
    },
    {
      id: "scene-4",
      label: "Minimalist Flatlay",
      prompt: "Place the exact ceramic mug on neutral beige linen with soft morning light.",
      tileNumber: 3,
    },
  ],
};

describe("parseScenePromptOutput", () => {
  it("parses raw valid JSON matching ScenePromptOutputSchema", () => {
    const parsed = parseScenePromptOutput(JSON.stringify(validOutput));
    expect(parsed.flowTileNumber).toBe(2);
    expect(parsed.prompts).toHaveLength(4);
  });

  it("unwraps NDJSON stream-json result with markdown fenced JSON", () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init", model: "sonnet" }),
      JSON.stringify({
        type: "result",
        result: "```json\n" + JSON.stringify(validOutput) + "\n```",
      }),
    ].join("\n");

    const parsed = parseScenePromptOutput(ndjson);
    expect(parsed.flowPrompt).toBe(validOutput.flowPrompt);
    expect(parsed.prompts[0].label).toBe("Hero Marble Counter");
  });

  it("throws on invalid or missing ScenePromptOutput payload", () => {
    expect(() => parseScenePromptOutput("not json")).toThrow();
    expect(() =>
      parseScenePromptOutput(JSON.stringify({ is_error: true, result: "cli failure" }))
    ).toThrow(/cli failure/);
    expect(() =>
      parseScenePromptOutput(
        JSON.stringify({ ...validOutput, prompts: [] })
      )
    ).toThrow();
    expect(() =>
      parseScenePromptOutput(
        JSON.stringify({
          ...validOutput,
          prompts: Array.from({ length: 11 }, (_, i) => ({
            ...validOutput.prompts[0],
            id: `scene-${i + 1}`,
          })),
        })
      )
    ).toThrow();
  });
});

describe("resolveTileToImageId", () => {
  const manifest = {
    images: [
      { position: 1, id: "img-a", role: "main" as const, reference: true },
      { position: 2, id: "img-b", role: "variation" as const, reference: false },
      { position: 3, id: "img-c", role: "description" as const, reference: false },
    ],
  };

  it("maps 1-based tile numbers to product image IDs", () => {
    expect(resolveTileToImageId(manifest, 1)).toBe("img-a");
    expect(resolveTileToImageId(manifest, 2)).toBe("img-b");
    expect(resolveTileToImageId(manifest, 3)).toBe("img-c");
  });

  it("falls back to first tile when tileNumber is out of range", () => {
    expect(resolveTileToImageId(manifest, 99)).toBe("img-a");
    expect(resolveTileToImageId(manifest, 0)).toBe("img-a");
  });

  it("returns null when manifest has no images", () => {
    expect(resolveTileToImageId({ images: [] }, 1)).toBeNull();
  });
});

describe("buildPromptPackZip", () => {
  const pack: ScenePromptPackPayload = {
    id: "pack-1",
    workspace_id: "ws-1",
    product_id: "prod-1",
    job_id: "job-1",
    flow_prompt: validOutput.flowPrompt,
    flow_reference_image_id: "img-b",
    prompts: [
      { ...validOutput.prompts[0], referenceImageId: "img-a" },
      { ...validOutput.prompts[1], referenceImageId: "img-a" },
      { ...validOutput.prompts[2], referenceImageId: "img-b" },
      { ...validOutput.prompts[3], referenceImageId: "img-c" },
    ],
    created_at: "2026-11-21T00:00:00Z",
    updated_at: "2026-11-21T00:00:00Z",
  };

  const imagesById = new Map<string, PromptPackImageSource>([
    ["img-a", { id: "img-a", storage_kind: "remote_cdn", remote_url: "https://example.com/a.jpg" }],
    ["img-b", { id: "img-b", storage_kind: "remote_cdn", remote_url: "https://example.com/b.png" }],
    ["img-c", { id: "img-c", storage_kind: "remote_cdn", remote_url: "https://example.com/c.webp" }],
  ]);

  it("builds flow mode ZIP with reference.<ext> and prompt.txt", async () => {
    const fetchMock = vi.fn(async () => ({
      buffer: Buffer.from("png-bytes"),
      contentType: "image/png",
    }));

    const { zipBuffer, filename } = await buildPromptPackZip(
      pack,
      imagesById,
      "flow",
      fetchMock
    );
    expect(filename).toBe("scene-prompts-flow.zip");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const zip = await JSZip.loadAsync(zipBuffer);
    const names = Object.keys(zip.files);
    expect(names).toContain("reference.png");
    expect(names).toContain("prompt.txt");
    expect(await zip.file("prompt.txt")?.async("string")).toBe(pack.flow_prompt);
  });

  it("builds separate mode ZIP with deduplicated images, prompts.txt, and numbered folders", async () => {
    const fetchMock = vi.fn(async (src: { remoteUrl?: string | null }) => {
      if (src.remoteUrl?.endsWith(".png")) {
        return { buffer: Buffer.from("b-bytes"), contentType: "image/png" };
      }
      if (src.remoteUrl?.endsWith(".webp")) {
        return { buffer: Buffer.from("c-bytes"), contentType: "image/webp" };
      }
      return { buffer: Buffer.from("a-bytes"), contentType: "image/jpeg" };
    });

    const { zipBuffer, filename } = await buildPromptPackZip(
      pack,
      imagesById,
      "separate",
      fetchMock
    );
    expect(filename).toBe("scene-prompts-separate.zip");
    // img-a is referenced twice (prompts 1 & 2), so only 3 unique images should be fetched
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const zip = await JSZip.loadAsync(zipBuffer);
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);

    const imageEntries = names.filter((n) => n.startsWith("images/"));
    expect(imageEntries).toEqual([
      "images/01-img-a.jpg",
      "images/02-img-b.png",
      "images/03-img-c.webp",
    ]);

    expect(names).toContain("prompts.txt");
    expect(names).toContain("01-hero-marble-counter/prompt.txt");
    expect(names).toContain("02-warm-wood-nook/prompt.txt");
    expect(names).toContain("03-cozy-desk-setup/prompt.txt");
    expect(names).toContain("04-minimalist-flatlay/prompt.txt");
  });

  it("still generates a valid zip with IMAGE_FETCH_NOTES.txt if a remote image fails to fetch", async () => {
    const failingFetcher = async () => {
      throw new Error("getaddrinfo ENOENT ae-pic-a1.aliexpress-media.com");
    };
    const result = await buildPromptPackZip(pack, imagesById, "flow", failingFetcher);
    const loaded = await JSZip.loadAsync(result.zipBuffer);
    expect(Object.keys(loaded.files)).toContain("prompt.txt");
    expect(Object.keys(loaded.files)).toContain("IMAGE_FETCH_NOTES.txt");
  });

  it("builds flow-agent mode ZIP with main/angle references, agent brief, instructions, video prompt, and README", async () => {
    const fetchMock = vi.fn(async (src: { remoteUrl?: string | null }) => {
      if (src.remoteUrl?.endsWith(".png")) {
        return { buffer: Buffer.from("b-bytes"), contentType: "image/png" };
      }
      if (src.remoteUrl?.endsWith(".webp")) {
        return { buffer: Buffer.from("c-bytes"), contentType: "image/webp" };
      }
      return { buffer: Buffer.from("a-bytes"), contentType: "image/jpeg" };
    });

    const packWithAnalysis: ScenePromptPackPayload = {
      ...pack,
      analysis: {
        productType: "Handcrafted ceramic mug with floral glaze",
        scaleAndSetting: "Standard 12oz mug for kitchen counter or desk",
        rationale: "Lifestyle surfaces highlight scale and glaze texture.",
      },
    };

    const { zipBuffer, filename } = await buildPromptPackZip(
      packWithAnalysis,
      imagesById,
      "flow-agent",
      fetchMock,
      { productTitle: "Floral Ceramic Mug" }
    );

    expect(filename).toBe("scene-prompts-flow-agent.zip");
    // Primary img-b + 2 unique secondary angles (img-a, img-c) = 3 fetches
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const zip = await JSZip.loadAsync(zipBuffer);
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);

    expect(names).toContain("00-reference-main.png");
    expect(names).toContain("01-reference-angle.jpg");
    expect(names).toContain("02-reference-angle.webp");
    expect(names).toContain("00-all-in-one-prompt.txt");
    expect(names).toContain("01-agent-instructions.txt");
    expect(names).toContain("02-agent-batch-prompt.txt");
    expect(names).toContain("03-veo-video-prompt.txt");
    expect(names).toContain("README-FLOW-AGENT.txt");

    const allInOne = await zip.file("00-all-in-one-prompt.txt")?.async("string");
    const instructions = await zip.file("01-agent-instructions.txt")?.async("string");
    const batchPrompt = await zip.file("02-agent-batch-prompt.txt")?.async("string");
    expect(allInOne).toContain(instructions ?? "");
    expect(allInOne).toContain(batchPrompt ?? "");
    expect(batchPrompt).toContain("Floral Ceramic Mug");
    expect(batchPrompt).toContain("1. [Hero Marble Counter]");
    expect(batchPrompt).toContain("4. [Minimalist Flatlay]");
  });
});

describe("buildFlowAgentBrief", () => {
  it("builds identity-locked instructions, 4-shot batch prompt, and Veo 3.1 video prompt", () => {
    const brief = buildFlowAgentBrief({
      productTitle: "Floral Ceramic Mug",
      analysis: {
        productType: "Handcrafted ceramic mug",
        scaleAndSetting: "12oz mug on tabletop",
        rationale: "Tabletop context fits daily drinkware.",
      },
      prompts: validOutput.prompts,
    });

    expect(brief.agentInstructions).toContain("Handcrafted ceramic mug");
    expect(brief.agentInstructions).toContain("12oz mug on tabletop");
    expect(brief.agentInstructions).toContain("NEVER combine shots into a grid, collage");
    expect(brief.agentInstructions).toContain("Original Scene Only (Discard Reference Background)");
    expect(brief.allInOnePrompt).toContain("Original Scene Only (Discard Reference Background)");

    expect(brief.batchPrompt).toContain("4 separate full-frame standalone Etsy listing photos");
    for (const p of validOutput.prompts) {
      expect(brief.batchPrompt).toContain(`[${p.label}] ${p.prompt}`);
    }

    expect(brief.allInOnePrompt).toBe(
      `${brief.agentInstructions}\n\n${brief.batchPrompt}`
    );

    expect(brief.videoPrompt).toContain("5-second tabletop dolly-in");
    expect(brief.videoPrompt).toContain("Handcrafted ceramic mug");
  });
});

describe("resolveEffectiveSceneSlots & blueprint instruction", () => {
  it("falls back to DEFAULT_SCENE_SLOTS when null, empty, or all disabled", () => {
    expect(resolveEffectiveSceneSlots(null)).toEqual(DEFAULT_SCENE_SLOTS);
    expect(resolveEffectiveSceneSlots([])).toEqual(DEFAULT_SCENE_SLOTS);
    expect(
      resolveEffectiveSceneSlots(
        DEFAULT_SCENE_SLOTS.map((s) => ({ ...s, enabled: false }))
      )
    ).toEqual(DEFAULT_SCENE_SLOTS);
  });

  it("filters disabled slots and caps at 10 active slots", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ({
      id: `s-${i + 1}`,
      label: `Scene ${i + 1}`,
      mode: "auto" as const,
      prompt: "",
      enabled: i !== 1, // disable index 1
    }));
    const effective = resolveEffectiveSceneSlots(twelve);
    expect(effective).toHaveLength(10);
    expect(effective.some((s) => s.id === "s-2")).toBe(false);
  });

  it("injects 6-slot blueprint and custom slot directions into buildScenePromptPackInstruction", () => {
    const customSlots = ETSY_6_SCENE_SLOTS.map((slot, idx) =>
      idx === 4
        ? {
            ...slot,
            mode: "custom" as const,
            prompt: "Lamp switched ON at dusk against textured plaster wall.",
          }
        : slot
    );
    const instruction = buildScenePromptPackInstruction({
      productTitle: "Bauhaus Lamp",
      sheetPath: "/tmp/sheet.png",
      sceneSlots: customSlots,
    });

    expect(instruction).toContain("an array of exactly 6 objects");
    expect(instruction).toContain("Warm Evening / Mood");
    expect(instruction).toContain(
      "CUSTOM DIRECTION (adapt to this product's exact geometry & analysis): Lamp switched ON at dusk against textured plaster wall."
    );
  });
});

describe("buildScenePromptPackInstruction", () => {
  it("injects Shop Scene Design Theme / Inspo Baseline when provided", () => {
    const instruction = buildScenePromptPackInstruction({
      productTitle: "Ceramic Mug",
      sheetPath: "/tmp/sheet.png",
      sceneDesignTheme: "  Warm sunlit travertine stone, soft linen accents, editorial shadows.  ",
    });

    expect(instruction).toContain("Shop Scene Design Theme / Inspo Baseline:");
    expect(instruction).toContain("Warm sunlit travertine stone, soft linen accents, editorial shadows.");
    expect(instruction).toContain(
      "Follow this aesthetic, lighting, surface, and mood across all generated scene prompts."
    );
  });

  it("omits Shop Scene Design Theme / Inspo Baseline when blank or omitted", () => {
    const omitted = buildScenePromptPackInstruction({
      productTitle: "Ceramic Mug",
      sheetPath: "/tmp/sheet.png",
    });
    const blank = buildScenePromptPackInstruction({
      productTitle: "Ceramic Mug",
      sheetPath: "/tmp/sheet.png",
      sceneDesignTheme: "   \n  ",
    });

    expect(omitted).not.toContain("Shop Scene Design Theme / Inspo Baseline");
    expect(blank).not.toContain("Shop Scene Design Theme / Inspo Baseline");
  });
});

describe("buildBatchFlowAgentZip", () => {
  it("bundles numbered product folders, checklist, and skips items without prompt packs", async () => {
    const pack7: ScenePromptPackPayload = {
      id: "pack-7",
      workspace_id: "ws-1",
      product_id: "prod-7",
      job_id: "job-7",
      analysis: {
        productType: "Bauhaus Sling Chair",
        scaleAndSetting: "Lounge chair in sunlit living room",
        rationale: "Shows tubular steel frame.",
      },
      flow_prompt: "Flow prompt",
      flow_reference_image_id: "img-main",
      prompts: validOutput.prompts.map((p) => ({
        ...p,
        referenceImageId: "img-main",
      })),
      created_at: "2026-11-27T00:00:00.000Z",
      updated_at: "2026-11-27T00:00:00.000Z",
    };

    const imagesById = new Map<string, PromptPackImageSource>([
      ["img-main", { id: "img-main", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/main.jpg", r2_key: null }],
      ["img-2", { id: "img-2", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/angle2.png", r2_key: null }],
    ]);

    const fakeFetch = vi.fn(async ({ remoteUrl }: { remoteUrl?: string | null }) => ({
      buffer: Buffer.from(`img:${remoteUrl}`),
      contentType: remoteUrl?.endsWith(".png") ? "image/png" : "image/jpeg",
    }));

    const result = await buildBatchFlowAgentZip(
      [
        {
          productId: "prod-7",
          itemNumber: "007",
          title: "Bauhaus Tubular Sling Chair",
          pack: pack7,
          imagesById,
        },
        {
          productId: "prod-8",
          itemNumber: "008",
          title: "Pending Lamp",
          pack: null,
          imagesById: new Map(),
        },
      ],
      fakeFetch
    );

    expect(result.includedCount).toBe(1);
    expect(result.skippedItems).toEqual(["#008 — Pending Lamp"]);
    expect(result.filename).toBe("flow-batch-007.zip");

    const zip = await JSZip.loadAsync(result.zipBuffer);
    const names = Object.keys(zip.files);
    expect(names).toContain("00-BATCH-CHECKLIST.txt");
    expect(names).toContain("007-bauhaus-tubular-sling-chair/007-ref-main.jpg");
    expect(names).toContain("007-bauhaus-tubular-sling-chair/00-all-in-one-prompt.txt");
    expect(names).toContain("007-bauhaus-tubular-sling-chair/01-agent-instructions.txt");
    expect(names).toContain("007-bauhaus-tubular-sling-chair/02-agent-batch-prompt.txt");
    expect(names).toContain("007-bauhaus-tubular-sling-chair/03-veo-video-prompt.txt");

    const checklist = await zip.file("00-BATCH-CHECKLIST.txt")?.async("string");
    expect(checklist).toContain("Included products (1):");
    expect(checklist).toContain("#008 — Pending Lamp");
  });

  it("falls back to fallbackReferenceImageId and imagesById when pack reference IDs are null", async () => {
    const nullRefPack: ScenePromptPackPayload = {
      id: "pack-4",
      workspace_id: "ws-1",
      product_id: "prod-4",
      job_id: "job-4",
      analysis: {
        productType: "Console Table",
        scaleAndSetting: "Entryway console table",
        rationale: "Fits foyer wall.",
      },
      flow_prompt: "Flow prompt",
      flow_reference_image_id: null,
      prompts: validOutput.prompts.map((p) => ({
        ...p,
        referenceImageId: null,
      })),
      created_at: "2026-11-27T00:00:00.000Z",
      updated_at: "2026-11-27T00:00:00.000Z",
    };

    const imagesById = new Map<string, PromptPackImageSource>([
      ["img-1", { id: "img-1", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/1.jpg", r2_key: null }],
      ["img-2", { id: "img-2", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/2.png", r2_key: null }],
      ["img-3", { id: "img-3", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/3.jpg", r2_key: null }],
    ]);

    const fakeFetch = vi.fn(async ({ remoteUrl }: { remoteUrl?: string | null }) => ({
      buffer: Buffer.from(`img:${remoteUrl}`),
      contentType: remoteUrl?.endsWith(".png") ? "image/png" : "image/jpeg",
    }));

    const result = await buildBatchFlowAgentZip(
      [
        {
          productId: "prod-4",
          itemNumber: "004",
          title: "Rustic Wood Console Table",
          fallbackReferenceImageId: "img-1",
          pack: nullRefPack,
          imagesById,
        },
      ],
      fakeFetch
    );

    const zip = await JSZip.loadAsync(result.zipBuffer);
    const names = Object.keys(zip.files);
    expect(names).toContain("004-rustic-wood-console-table/004-ref-main.jpg");
    expect(names).toContain("004-rustic-wood-console-table/004-ref-angle-1.png");
    expect(names).toContain("004-rustic-wood-console-table/004-ref-angle-2.jpg");
  });

  it("resolves AI tileNumber via orderedImageIds and skips /48x48.png UI icon paths", async () => {
    const tileOnlyPack: ScenePromptPackPayload = {
      id: "pack-7-tiles",
      workspace_id: "ws-1",
      product_id: "prod-7",
      job_id: "job-7",
      analysis: {
        productType: "Bauhaus Chair",
        scaleAndSetting: "Living room armchair",
        rationale: "Shows chrome frame.",
      },
      flow_prompt: "Flow prompt",
      flow_reference_image_id: null,
      prompts: [
        { ...validOutput.prompts[0], tileNumber: 3, referenceImageId: null },
        { ...validOutput.prompts[1], tileNumber: 1, referenceImageId: null },
        { ...validOutput.prompts[2], tileNumber: 4, referenceImageId: null },
        { ...validOutput.prompts[3], tileNumber: 3, referenceImageId: null },
      ] as ScenePromptPackPayload["prompts"],
      created_at: "2026-11-27T00:00:00.000Z",
      updated_at: "2026-11-27T00:00:00.000Z",
    };

    const imagesById = new Map<string, PromptPackImageSource>([
      ["img-1", { id: "img-1", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/hero.jpg", r2_key: null }],
      ["img-icon", { id: "img-icon", storage_kind: "remote_cdn", remote_url: "https://ae-pic-a1.aliexpress-media.com/kf/S4d3b/48x48.png_.avif", r2_key: null }],
      ["img-3", { id: "img-3", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/angle3.png", r2_key: null }],
      ["img-4", { id: "img-4", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/detail4.jpg", r2_key: null }],
    ]);

    const fetchedUrls: string[] = [];
    const fakeFetch = vi.fn(async ({ remoteUrl }: { remoteUrl?: string | null }) => {
      if (remoteUrl) fetchedUrls.push(remoteUrl);
      return {
        buffer: Buffer.from(`img:${remoteUrl}`),
        contentType: remoteUrl?.endsWith(".png") ? "image/png" : "image/jpeg",
      };
    });

    const result = await buildBatchFlowAgentZip(
      [
        {
          productId: "prod-7",
          itemNumber: "007",
          title: "Bauhaus Chair",
          fallbackReferenceImageId: "img-1",
          orderedImageIds: ["img-1", "img-icon", "img-3", "img-4"],
          pack: tileOnlyPack,
          imagesById,
        },
      ],
      fakeFetch
    );

    expect(fetchedUrls).not.toContain("https://ae-pic-a1.aliexpress-media.com/kf/S4d3b/48x48.png_.avif");
    expect(fetchedUrls).toEqual([
      "https://cdn.example.com/angle3.png",
      "https://cdn.example.com/hero.jpg",
      "https://cdn.example.com/detail4.jpg",
    ]);

    const zip = await JSZip.loadAsync(result.zipBuffer);
    const names = Object.keys(zip.files);
    expect(names).toContain("007-bauhaus-chair/007-ref-main.png");
    expect(names).toContain("007-bauhaus-chair/007-ref-angle-1.jpg");
    expect(names).toContain("007-bauhaus-chair/007-ref-angle-2.jpg");
  });

  it("includes Smart Reference Picker bad-tile disqualification and multi-angle selection in instructions", () => {
    const instruction = buildScenePromptPackInstruction({
      productTitle: "Bauhaus Chair",
      sheetPath: "/tmp/sheet.jpg",
    });

    expect(instruction).toContain("SMART REFERENCE PICKER");
    expect(instruction).toContain("DISQUALIFY bad tiles");
    expect(instruction).toContain("dimension charts");
    expect(instruction).toContain("watermarks");
    expect(instruction).toContain("8 complementary clean angles");
    expect(instruction).toContain("fresh, original, usage-appropriate interior");
  });

  it("bundles slot template images into single and batch Flow Agent ZIPs and mentions them in batch prompt", async () => {
    const imagesById = new Map([
      ["img-1", { id: "img-1", storage_kind: "remote_cdn", remote_url: "https://cdn.example.com/hero.jpg", r2_key: null }],
    ]);
    const pack = {
      id: "pack-tpl",
      workspace_id: "ws-1",
      product_id: "prod-1",
      job_id: "job-1",
      flow_prompt: "Generate scenes",
      flow_reference_image_id: "img-1",
      prompts: [
        { id: "hero", label: "Hero Thumbnail", prompt: "Hero shot", tileNumber: 1, referenceImageId: "img-1" },
        { id: "scale", label: "Scale Comparison", prompt: "Scale comparison", tileNumber: 1, referenceImageId: "img-1" },
      ],
      created_at: "2026-12-11T00:00:00Z",
      updated_at: "2026-12-11T00:00:00Z",
    };
    const slotTemplates = [
      {
        slotId: "scale",
        label: "Scale Comparison",
        r2Key: "workspaces/ws-1/shop-profiles/shop-1/slot-templates/scale.jpg",
      },
    ];
    const fakeFetch = vi.fn(async ({ r2Key, remoteUrl }: { r2Key?: string | null; remoteUrl?: string | null }) => ({
      buffer: Buffer.from(r2Key || remoteUrl || "img"),
      contentType: "image/jpeg",
    }));

    const single = await buildPromptPackZip(pack, imagesById, "flow-agent", fakeFetch, {
      productTitle: "Bauhaus Chair",
      workspaceId: "ws-1",
      slotTemplates,
    });
    const singleZip = await JSZip.loadAsync(single.zipBuffer);
    expect(Object.keys(singleZip.files)).toContain("template-scale-comparison.jpg");
    const singlePrompt = await singleZip.file("02-agent-batch-prompt.txt")?.async("string");
    expect(singlePrompt).toContain("template-scale-comparison.jpg");

    const batch = await buildBatchFlowAgentZip(
      [
        {
          productId: "prod-1",
          itemNumber: "001",
          title: "Bauhaus Chair",
          pack,
          imagesById,
          workspaceId: "ws-1",
          slotTemplates,
        },
      ],
      fakeFetch
    );
    const batchZip = await JSZip.loadAsync(batch.zipBuffer);
    expect(Object.keys(batchZip.files)).toContain("001-bauhaus-chair/001-template-scale-comparison.jpg");
    const batchPrompt = await batchZip.file("001-bauhaus-chair/02-agent-batch-prompt.txt")?.async("string");
    expect(batchPrompt).toContain("001-template-scale-comparison.jpg");
  });

  it("buildTileZoomGuidance includes pinned sizing tile paths and automatic zoom-in rules", () => {
    const withPinned = buildTileZoomGuidance({
      tileCount: 12,
      pinnedSizingTiles: [2, 9],
      tilesDir: "./tiles",
    });
    expect(withPinned).toContain("./tiles/tile-01.jpg .. ./tiles/tile-12.jpg");
    expect(withPinned).toContain("./tiles/tile-02.jpg (#2), ./tiles/tile-09.jpg (#9)");
    expect(withPinned).toContain("AUTOMATIC ZOOM-IN FOR DIMENSIONS");

    const autoOnly = buildTileZoomGuidance({
      tileCount: 5,
      pinnedSizingTiles: [],
      tilesDir: "./tiles",
    });
    expect(autoOnly).not.toContain("PINNED SIZING");
    expect(autoOnly).toContain("AUTOMATIC ZOOM-IN FOR DIMENSIONS");
  });

  it("caps single and batch Flow Agent ZIPs at 8 reference images (1 main + 7 secondary angles)", async () => {
    const orderedIds = Array.from({ length: 10 }, (_, idx) => `img-${idx + 1}`);
    const imagesById = new Map(
      orderedIds.map((id, idx) => [
        id,
        {
          id,
          storage_kind: "remote_cdn",
          remote_url: `https://cdn.example.com/photo-${idx + 1}.jpg`,
          r2_key: null,
        },
      ])
    );
    const pack = {
      id: "pack-10",
      workspace_id: "ws-1",
      product_id: "prod-10",
      job_id: "job-10",
      flow_prompt: "Generate scenes",
      flow_reference_image_id: "img-1",
      prompts: [
        { id: "hero", label: "Hero", prompt: "Hero shot", tileNumber: 1, referenceImageId: "img-1" },
        { id: "side", label: "Side", prompt: "Side shot", tileNumber: 2, referenceImageId: "img-2" },
      ],
      created_at: "2026-12-12T00:00:00Z",
      updated_at: "2026-12-12T00:00:00Z",
    };
    const fakeFetch = vi.fn(async ({ remoteUrl }: { remoteUrl?: string | null }) => ({
      buffer: Buffer.from(remoteUrl || "img"),
      contentType: "image/jpeg",
    }));

    const single = await buildPromptPackZip(pack, imagesById, "flow-agent", fakeFetch, {
      productTitle: "Sculpted Chair",
      orderedImageIds: orderedIds,
    });
    const singleZip = await JSZip.loadAsync(single.zipBuffer);
    const singleNames = Object.keys(singleZip.files).filter((n) => !singleZip.files[n].dir);
    expect(singleNames).toContain("00-reference-main.jpg");
    for (let i = 1; i <= 7; i += 1) {
      expect(singleNames).toContain(`0${i}-reference-angle.jpg`);
    }
    expect(singleNames).not.toContain("08-reference-angle.jpg");

    const batch = await buildBatchFlowAgentZip(
      [
        {
          productId: "prod-10",
          itemNumber: "010",
          title: "Sculpted Chair",
          pack,
          imagesById,
          orderedImageIds: orderedIds,
          workspaceId: "ws-1",
        },
      ],
      fakeFetch
    );
    const batchZip = await JSZip.loadAsync(batch.zipBuffer);
    const batchNames = Object.keys(batchZip.files).filter((n) => !batchZip.files[n].dir);
    expect(batchNames).toContain("010-sculpted-chair/010-ref-main.jpg");
    for (let i = 1; i <= 7; i += 1) {
      expect(batchNames).toContain(`010-sculpted-chair/010-ref-angle-${i}.jpg`);
    }
    expect(batchNames).not.toContain("010-sculpted-chair/010-ref-angle-8.jpg");
  });
});
