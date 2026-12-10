import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import sharp from "sharp";
import {
  FakeImageProvider,
  OpenAiImageProvider,
  GoogleNanoBananaProvider,
  applyStrictProductLock,
  extractProductCutout,
  getImageProvider,
  setImageProviderForTesting,
  SCENE_PRESETS,
  type GenerateSceneInput,
} from "@/services/image-provider-adapter";
import { ImageProviderError } from "@/services/errors";
import { buildCloudScenePrompt } from "@/lib/scene-flow-agent";

describe("ImageProviderAdapter (Seam 1)", () => {
  let sampleProductBuffer: Buffer;

  beforeEach(async () => {
    // Create a 200x200 sample product on transparent/white background
    sampleProductBuffer = await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 1 }, // red product
      },
    })
      .png()
      .toBuffer();
  });

  afterEach(() => {
    setImageProviderForTesting(null);
    vi.restoreAllMocks();
  });

  it("FakeImageProvider generates deterministic 1024x1024 image buffers", async () => {
    const fake = new FakeImageProvider();
    const results = await fake.generateSceneVariants({
      provider: "openai-gpt-image",
      prompt: "A beautiful marble pedestal",
      referenceImage: sampleProductBuffer,
      count: 2,
    });

    expect(results).toHaveLength(2);
    expect(results[0].width).toBe(1024);
    expect(results[0].height).toBe(1024);
    expect(results[0].provider).toBe("openai-gpt-image");
    expect(results[0].modelId).toBe("fake-image-1");

    const meta = await sharp(results[0].buffer).metadata();
    expect(meta.width).toBe(1024);
    expect(meta.height).toBe(1024);
  });

  it("OpenAiImageProvider calls /v1/images/edits with model gpt-image-2.5-sunburst, no input_fidelity, 1024x1024", async () => {
    const mockFetch = vi.fn().mockImplementation(async (url: string, init: RequestInit) => {
      expect(url).toContain("/v1/images/edits");
      expect(init.method).toBe("POST");

      const body = init.body as FormData;
      expect(body.get("model")).toBe("gpt-image-2.5-sunburst");
      expect(body.get("input_fidelity")).toBeNull();
      expect(body.get("size")).toBe("1024x1024");
      expect(body.get("response_format")).toBeNull();
      expect(body.get("prompt")).toBe("Marble pedestal hero");

      // Generate a small 1x1 transparent png in base64
      const dummyPng = await sharp({
        create: {
          width: 64,
          height: 64,
          channels: 4,
          background: { r: 200, g: 200, b: 200, alpha: 1 },
        },
      })
        .png()
        .toBuffer();

      return new Response(
        JSON.stringify({
          data: [{ b64_json: dummyPng.toString("base64") }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const provider = new OpenAiImageProvider({ apiKey: "test-openai-key", fetchFn: mockFetch });
    const results = await provider.generateSceneVariants({
      provider: "openai-gpt-image",
      prompt: "Marble pedestal hero",
      referenceImage: sampleProductBuffer,
      count: 1,
    });

    expect(results).toHaveLength(1);
    expect(results[0].provider).toBe("openai-gpt-image");
    expect(results[0].modelId).toBe("gpt-image-2.5-sunburst");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("OpenAiImageProvider upgrades retired gpt-image-1.5 env values to gpt-image-2.5-sunburst", async () => {
    const prev = process.env.OPENAI_IMAGE_MODEL;
    process.env.OPENAI_IMAGE_MODEL = " gpt-image-1.5 \r\n";
    try {
      const mockFetch = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
        const body = init.body as FormData;
        expect(body.get("model")).toBe("gpt-image-2.5-sunburst");
        const dummyPng = await sharp({
          create: {
            width: 32,
            height: 32,
            channels: 4,
            background: { r: 200, g: 200, b: 200, alpha: 1 },
          },
        })
          .png()
          .toBuffer();
        return new Response(
          JSON.stringify({ data: [{ b64_json: dummyPng.toString("base64") }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      });

      const provider = new OpenAiImageProvider({ apiKey: "test-openai-key", fetchFn: mockFetch });
      const results = await provider.generateSceneVariants({
        provider: "openai-gpt-image",
        prompt: "Marble pedestal hero",
        referenceImage: sampleProductBuffer,
        count: 1,
      });
      expect(results[0].modelId).toBe("gpt-image-2.5-sunburst");
    } finally {
      if (prev === undefined) delete process.env.OPENAI_IMAGE_MODEL;
      else process.env.OPENAI_IMAGE_MODEL = prev;
    }
  });

  it("maps upstream 400 and 429 provider responses to ImageProviderError with redacted messages", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const openAiFetch = vi.fn().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          error: {
            message: "Invalid request with sk-secret1234567890",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      )
    );
    const openAi = new OpenAiImageProvider({ apiKey: "sk-secret1234567890", fetchFn: openAiFetch });
    await expect(
      openAi.generateSceneVariants({
        provider: "openai-gpt-image",
        prompt: "Test",
        referenceImage: sampleProductBuffer,
      })
    ).rejects.toMatchObject({
      name: "ImageProviderError",
      status: 502,
    });

    try {
      await openAi.generateSceneVariants({
        provider: "openai-gpt-image",
        prompt: "Test",
        referenceImage: sampleProductBuffer,
      });
    } catch (err) {
      expect(err).toBeInstanceOf(ImageProviderError);
      expect((err as Error).message).not.toContain("sk-secret1234567890");
    }

    const nanoFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { message: "Quota exceeded for AIzaSecretKey123456789" },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      )
    );
    const nano = new GoogleNanoBananaProvider({ apiKey: "AIzaSecretKey123456789", fetchFn: nanoFetch });
    await expect(
      nano.generateSceneVariants({
        provider: "google-nanobanana",
        prompt: "Test",
        referenceImage: sampleProductBuffer,
      })
    ).rejects.toMatchObject({
      name: "ImageProviderError",
      status: 429,
    });
    spy.mockRestore();
  });

  it("GoogleNanoBananaProvider calls gemini-2.5-flash-image with image inlineData and responseModalities IMAGE", async () => {
    const mockFetch = vi.fn().mockImplementation(async (url: string, init: RequestInit) => {
      expect(url).toContain("gemini-2.5-flash-image:generateContent");
      expect(init.method).toBe("POST");

      const parsed = JSON.parse(init.body as string);
      expect(parsed.generationConfig.responseModalities).toEqual(["IMAGE"]);
      expect(parsed.contents[0].parts[0].inlineData).toBeDefined();
      expect(parsed.contents[0].parts[1].text).toBe("Warm daily context");

      const dummyPng = await sharp({
        create: {
          width: 64,
          height: 64,
          channels: 4,
          background: { r: 100, g: 150, b: 200, alpha: 1 },
        },
      })
        .png()
        .toBuffer();

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: "image/png",
                      data: dummyPng.toString("base64"),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const provider = new GoogleNanoBananaProvider({ apiKey: "test-gemini-key", fetchFn: mockFetch });
    const results = await provider.generateSceneVariants({
      provider: "google-nanobanana",
      prompt: "Warm daily context",
      referenceImage: sampleProductBuffer,
      count: 1,
    });

    expect(results).toHaveLength(1);
    expect(results[0].provider).toBe("google-nanobanana");
    expect(results[0].modelId).toBe("gemini-2.5-flash-image");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("Strict Product Lock: extractProductCutout and applyStrictProductLock composite 1:1 original pixels over scene", async () => {
    // 1. Create a 400x400 white canvas with a distinct 100x100 blue square in center (the product)
    const originalWithProduct = await sharp({
      create: {
        width: 400,
        height: 400,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .composite([
        {
          input: await sharp({
            create: {
              width: 100,
              height: 100,
              channels: 4,
              background: { r: 0, g: 0, b: 255, alpha: 1 }, // pure blue product
            },
          })
            .png()
            .toBuffer(),
          top: 150,
          left: 150,
        },
      ])
      .png()
      .toBuffer();

    // 2. Extract cutout
    const { cutout, mask } = await extractProductCutout(originalWithProduct);
    expect(cutout).toBeDefined();
    expect(mask).toBeDefined();

    // 3. Create a 1024x1024 background scene (e.g. green background)
    const generatedScene = await sharp({
      create: {
        width: 1024,
        height: 1024,
        channels: 4,
        background: { r: 0, g: 200, b: 0, alpha: 1 }, // green scene
      },
    })
      .png()
      .toBuffer();

    // 4. Composite product cutout on top
    const composite = await applyStrictProductLock({
      referenceImage: originalWithProduct,
      generatedScene,
    });

    expect(composite).toBeDefined();
    const compositeMeta = await sharp(composite).metadata();
    expect(compositeMeta.width).toBe(1024);
    expect(compositeMeta.height).toBe(1024);

    // Verify center pixel has the blue product color (channels: RGB)
    const { data } = await sharp(composite).raw().toBuffer({ resolveWithObject: true });
    // Center pixel of 1024x1024 is at x=512, y=512. Index = (512 * 1024 + 512) * 4
    const centerIdx = (512 * 1024 + 512) * compositeMeta.channels!;
    // Blue product is in center: blue channel should be high (> 200) and red should be low (< 50)
    expect(data[centerIdx + 2]).toBeGreaterThan(200); // B
    expect(data[centerIdx]).toBeLessThan(50); // R
  });

  it("SCENE_PRESETS contains the 4 required presets", () => {
    expect(SCENE_PRESETS.marble_wood_hero).toBeDefined();
    expect(SCENE_PRESETS.hand_held_lifestyle).toBeDefined();
    expect(SCENE_PRESETS.desk_flat_lay).toBeDefined();
    expect(SCENE_PRESETS.warm_daily_context).toBeDefined();
  });

  describe("getImageProvider factory & offline fallback", () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...originalEnv };
      setImageProviderForTesting(null);
    });

    it("falls back to FakeImageProvider when API keys are missing", () => {
      delete process.env.OPENAI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      delete process.env.GOOGLE_API_KEY;

      const openAiProvider = getImageProvider("openai-gpt-image");
      expect(openAiProvider).toBeInstanceOf(FakeImageProvider);

      const geminiProvider = getImageProvider("google-nanobanana");
      expect(geminiProvider).toBeInstanceOf(FakeImageProvider);
    });

    it("returns OpenAiImageProvider when OPENAI_API_KEY is present", () => {
      process.env.OPENAI_API_KEY = "sk-test-key-12345";
      const provider = getImageProvider("openai-gpt-image");
      expect(provider).toBeInstanceOf(OpenAiImageProvider);
    });

    it("returns GoogleNanoBananaProvider when GEMINI_API_KEY is present", () => {
      process.env.GEMINI_API_KEY = "gemini-test-key-12345";
      const provider = getImageProvider("google-nanobanana");
      expect(provider).toBeInstanceOf(GoogleNanoBananaProvider);
    });

    it("respects setImageProviderForTesting override even when keys exist", () => {
      process.env.OPENAI_API_KEY = "sk-test-key-12345";
      const mockAdapter = new FakeImageProvider();
      setImageProviderForTesting(mockAdapter);

      const provider = getImageProvider("openai-gpt-image");
      expect(provider).toBe(mockAdapter);
    });
  });

  describe("Flow-Agent multi-reference & identity lock", () => {
    it("OpenAiImageProvider sends image[] when additionalReferenceImages are provided on gpt-image-*", async () => {
      const dummyPng = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 200, g: 100, b: 50, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: [{ b64_json: dummyPng.toString("base64") }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );

      const provider = new OpenAiImageProvider({
        apiKey: "sk-test-12345",
        modelId: "gpt-image-2.5-sunburst",
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      await provider.generateSceneVariants({
        provider: "openai-gpt-image",
        prompt: "Editorial kitchen counter",
        referenceImage: sampleProductBuffer,
        additionalReferenceImages: [
          { buffer: sampleProductBuffer, mimeType: "image/png" },
          { buffer: sampleProductBuffer, mimeType: "image/png" },
        ],
        count: 1,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const sentBody = mockFetch.mock.calls[0]?.[1]?.body as FormData;
      expect(sentBody.getAll("image[]")).toHaveLength(3);
      expect(sentBody.getAll("image")).toHaveLength(0);
    });

    it("GoogleNanoBananaProvider sends multiple inlineData parts when additionalReferenceImages are provided", async () => {
      const dummyPng = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 50, g: 150, b: 200, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const mockFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ inlineData: { data: dummyPng.toString("base64") } }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

      const provider = new GoogleNanoBananaProvider({
        apiKey: "gemini-test-12345",
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      await provider.generateSceneVariants({
        provider: "google-nanobanana",
        prompt: "Editorial kitchen counter",
        referenceImage: sampleProductBuffer,
        additionalReferenceImages: [{ buffer: sampleProductBuffer, mimeType: "image/jpeg" }],
        count: 1,
      });

      const payload = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body));
      const parts = payload.contents[0].parts;
      expect(parts).toHaveLength(3);
      expect(parts[0].inlineData).toBeDefined();
      expect(parts[1].inlineData).toBeDefined();
      expect(parts[2].text).toBe("Editorial kitchen counter");
    });

    it("buildCloudScenePrompt includes product identity, multi-angle inspection, and SCENE DIRECTION", () => {
      const prompt = buildCloudScenePrompt({
        shotPrompt: "Warm oak desk by morning window",
        productTitle: "Bauhaus Brass Desk Lamp",
        analysis: {
          productType: "Brushed brass dome desk lamp",
          scaleAndSetting: "Compact 32cm tabletop accent lamp",
          rationale: "Grounded on solid oak.",
        },
        referenceCount: 3,
      });

      expect(prompt).toContain("PRODUCT IDENTITY LOCK");
      expect(prompt).toContain("Brushed brass dome desk lamp");
      expect(prompt).toContain("Compact 32cm tabletop accent lamp");
      expect(prompt).toContain("Inspect all 3 attached reference photos");
      expect(prompt).toContain("SCENE DIRECTION:\nWarm oak desk by morning window");
    });
  });
});
