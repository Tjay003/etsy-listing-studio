import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GoogleNanoBananaProvider,
  OpenAiImageProvider,
} from "@/services/image-provider-adapter";
import { PROVIDER_TIMEOUT_MS } from "@/lib/provider-timeout";

const ROUTES = [
  "jobs/route.ts",
  "products/[productId]/scenes/route.ts",
  "products/[productId]/scene-prompts/route.ts",
  "export/batch-pack/route.ts",
  "products/[productId]/export/pack/route.ts",
  "scene-prompts/batch-download/route.ts",
];

describe("provider route limits", () => {
  it.each(ROUTES)("%s runs on Node with a 300 s max duration", (route) => {
    const source = fs.readFileSync(
      path.resolve("src/app/api/workspaces/[workspaceId]", route),
      "utf8"
    );
    expect(source).toMatch(/export const maxDuration = 300;/);
    expect(source).toMatch(/export const runtime = "nodejs";/);
  });

  it("gives provider calls a timeout shorter than the route limit", () => {
    expect(PROVIDER_TIMEOUT_MS).toBeLessThan(300_000);
    expect(PROVIDER_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000);
  });
});

/** A fetch that never answers until its signal aborts. */
const hangingFetch = ((_url: string, init?: RequestInit) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
  })) as typeof fetch;

describe("image providers stop waiting at the provider timeout", () => {
  let reference: Buffer;
  const saved = process.env.PROVIDER_TIMEOUT_MS;

  beforeEach(async () => {
    process.env.PROVIDER_TIMEOUT_MS = "50";
    reference = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 9, g: 9, b: 9 } },
    })
      .png()
      .toBuffer();
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.PROVIDER_TIMEOUT_MS;
    else process.env.PROVIDER_TIMEOUT_MS = saved;
  });

  it("OpenAI render that never answers rejects instead of hanging", async () => {
    const provider = new OpenAiImageProvider({ apiKey: "k", fetchFn: hangingFetch });
    await expect(
      provider.generateSceneVariants({
        provider: "openai-gpt-image",
        prompt: "p",
        referenceImage: reference,
        count: 1,
      })
    ).rejects.toThrow(/timed out/i);
  });

  it("Gemini render that never answers rejects instead of hanging", async () => {
    const provider = new GoogleNanoBananaProvider({ apiKey: "k", fetchFn: hangingFetch });
    await expect(
      provider.generateSceneVariants({
        provider: "google-nanobanana",
        prompt: "p",
        referenceImage: reference,
        count: 1,
      })
    ).rejects.toThrow(/timed out/i);
  });

  it("keeps the renders that finished before a later one timed out", async () => {
    const b64 = (
      await sharp({
        create: { width: 64, height: 64, channels: 3, background: { r: 1, g: 2, b: 3 } },
      })
        .png()
        .toBuffer()
    ).toString("base64");
    let calls = 0;
    const firstOnly = ((url: string, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: [{ b64_json: b64 }] }), { status: 200 })
        );
      }
      return hangingFetch(url, init);
    }) as typeof fetch;

    const provider = new OpenAiImageProvider({ apiKey: "k", fetchFn: firstOnly });
    const results = await provider.generateSceneVariants({
      provider: "openai-gpt-image",
      prompt: "p",
      referenceImage: reference,
      count: 3,
    });
    expect(results).toHaveLength(1);
  });
});
