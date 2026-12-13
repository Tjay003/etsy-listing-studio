import sharp from "sharp";
import { PROVIDER_UNIT_COSTS, type ImageProviderId } from "@/lib/ai-usage-pricing";
import {
  describeProviderError,
  isProviderTimeout,
  providerDeadline,
} from "@/lib/provider-timeout";
import { ImageProviderError } from "./errors";

export const DEFAULT_OPENAI_IMAGE_MODEL = "gpt-image-2.5-sunburst";
const RETIRED_OPENAI_IMAGE_MODELS = new Set(["gpt-image-1.5", "gpt-image-1"]);

function redactSecrets(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "<REDACTED>")
    .replace(/\bAIza[A-Za-z0-9_-]{8,}\b/g, "<REDACTED>")
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, "Bearer <REDACTED>")
    .replace(/([?&](?:key|token|secret)=)[^&\s]+/gi, "$1<REDACTED>");
}

function toImageProviderError(
  providerLabel: string,
  status: number,
  rawBody: string
): ImageProviderError {
  const safeBody = redactSecrets(rawBody);
  console.error(`[image-provider] ${providerLabel} HTTP ${status}:`, safeBody.slice(0, 400));

  if (status === 429) {
    return new ImageProviderError(
      429,
      `${providerLabel} quota or rate limit reached. Try again shortly or switch to Flow ($0).`
    );
  }

  let detail = "";
  try {
    const parsed = JSON.parse(safeBody) as { error?: { message?: string } };
    if (typeof parsed?.error?.message === "string") {
      detail = parsed.error.message;
    }
  } catch {
    detail = safeBody;
  }
  const cleanDetail = redactSecrets(detail).replace(/\s+/g, " ").trim().slice(0, 200);
  return new ImageProviderError(
    502,
    cleanDetail
      ? `${providerLabel} error (${status}): ${cleanDetail}`
      : `${providerLabel} request failed (${status}).`
  );
}

export { PROVIDER_UNIT_COSTS, type ImageProviderId };

export interface ScenePreset {
  key: string;
  name: string;
  prompt: string;
}

export const SCENE_PRESETS: Record<string, ScenePreset> = {
  marble_wood_hero: {
    key: "marble_wood_hero",
    name: "Marble & wood hero",
    prompt:
      "Clean studio hero product shot standing upright on a smooth polished white Carrara marble pedestal with warm natural oak wood backdrop, soft morning directional sunlight, elegant minimalist luxury aesthetic, sharp focus, 8k",
  },
  hand_held_lifestyle: {
    key: "hand_held_lifestyle",
    name: "Hand-held lifestyle",
    prompt:
      "Authentic hand-held lifestyle shot, product held naturally in human hands, candid everyday indoor context, soft natural window light, aesthetic cozy blurred background, realistic perspective, sharp detail",
  },
  desk_flat_lay: {
    key: "desk_flat_lay",
    name: "Desk flat-lay",
    prompt:
      "Aesthetic top-down flat-lay on a clean Scandinavian wooden workspace desk, surrounded by aesthetic minimal desk accessories, ceramic coffee cup, linen notebook, warm indirect lighting, sharp detail",
  },
  warm_daily_context: {
    key: "warm_daily_context",
    name: "Warm daily context",
    prompt:
      "Warm cozy home lifestyle setting, product resting on a sunlit bedside table next to a small ceramic vase and reading glasses, warm golden hour ambient lighting, editorial product photography",
  },
};

export const CREDITS_PER_SCENE = 4;

export interface AdditionalReferenceImage {
  buffer: Buffer;
  mimeType?: string;
}

export interface GenerateSceneInput {
  provider: ImageProviderId;
  prompt: string;
  referenceImage: Buffer;
  referenceMimeType?: string;
  additionalReferenceImages?: AdditionalReferenceImage[];
  presetKey?: string | null;
  modelId?: string;
  strictProductLock?: boolean;
  mask?: Buffer;
  size?: string;
  count?: number;
}

export interface GeneratedVariantResult {
  buffer: Buffer;
  provider: ImageProviderId;
  modelId: string;
  width: number;
  height: number;
  format: "png" | "jpeg" | "webp";
  prompt: string;
  presetKey?: string | null;
  strictProductLock: boolean;
  estimatedUsdCost: number;
}

export interface ImageProviderAdapter {
  generateSceneVariants(input: GenerateSceneInput): Promise<GeneratedVariantResult[]>;
}

// ---------------------------------------------------------------------------
// Strict Product Lock: Foreground Cutout Extraction & Compositing
// ---------------------------------------------------------------------------

export interface ExtractedCutout {
  cutout: Buffer; // RGBA PNG with transparent background
  mask: Buffer; // Grayscale PNG mask (white foreground, black background)
  width: number;
  height: number;
}

/**
 * Extracts the product foreground cutout and alpha mask from a reference photo.
 * If the image already has transparency, it preserves the existing alpha channel.
 * Otherwise, it detects the background color (sampling from the corners) and generates
 * a clean alpha cutout with feathered edges.
 */
export async function extractProductCutout(imageBuffer: Buffer): Promise<ExtractedCutout> {
  const meta = await sharp(imageBuffer).metadata();
  const width = meta.width ?? 1024;
  const height = meta.height ?? 1024;

  const { data, info } = await sharp(imageBuffer)
    .toColorspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const totalPixels = info.width * info.height;
  const channels = info.channels; // 4 (RGBA)

  // Check if image already has transparent pixels
  let hasAlpha = false;
  for (let i = 0; i < totalPixels; i++) {
    if (data[i * channels + 3] < 240) {
      hasAlpha = true;
      break;
    }
  }

  const maskBuffer = Buffer.alloc(totalPixels);
  const cutoutBuffer = Buffer.from(data);

  if (hasAlpha) {
    for (let i = 0; i < totalPixels; i++) {
      const a = data[i * channels + 3];
      maskBuffer[i] = a;
    }
  } else {
    // Detect corner background color
    const corners = [
      0, // top-left
      (info.width - 1) * channels, // top-right
      (info.height - 1) * info.width * channels, // bottom-left
      (totalPixels - 1) * channels, // bottom-right
    ];

    let bgR = 0,
      bgG = 0,
      bgB = 0;
    for (const c of corners) {
      bgR += data[c];
      bgG += data[c + 1];
      bgB += data[c + 2];
    }
    bgR = Math.round(bgR / corners.length);
    bgG = Math.round(bgG / corners.length);
    bgB = Math.round(bgB / corners.length);

    const tolerance = 35; // Color distance tolerance

    for (let i = 0; i < totalPixels; i++) {
      const idx = i * channels;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const dist = Math.sqrt(
        Math.pow(r - bgR, 2) + Math.pow(g - bgG, 2) + Math.pow(b - bgB, 2)
      );

      if (dist < tolerance) {
        // Background pixel -> transparent
        cutoutBuffer[idx + 3] = 0;
        maskBuffer[i] = 0;
      } else {
        // Foreground product pixel -> opaque
        cutoutBuffer[idx + 3] = 255;
        maskBuffer[i] = 255;
      }
    }
  }

  // Convert maskBuffer to PNG
  const maskPng = await sharp(maskBuffer, {
    raw: { width: info.width, height: info.height, channels: 1 },
  })
    .png()
    .toBuffer();

  // Convert cutoutBuffer to PNG
  const cutoutPng = await sharp(cutoutBuffer, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();

  return {
    cutout: cutoutPng,
    mask: maskPng,
    width: info.width,
    height: info.height,
  };
}

export interface StrictProductLockParams {
  referenceImage: Buffer;
  generatedScene: Buffer;
  targetWidth?: number;
  targetHeight?: number;
}

/**
 * Strict Product Lock: Extracts 1:1 original product pixels and composites them
 * over the generated background scene using Sharp.
 */
export async function applyStrictProductLock(
  params: StrictProductLockParams
): Promise<Buffer> {
  const targetW = params.targetWidth ?? 1024;
  const targetH = params.targetHeight ?? 1024;

  const { cutout, width, height } = await extractProductCutout(params.referenceImage);

  // Resize cutout to fit target canvas while maintaining aspect ratio
  const maxDimension = Math.round(Math.min(targetW, targetH) * 0.75); // ~75% coverage
  const scale = Math.min(maxDimension / width, maxDimension / height, 1);
  const resizedW = Math.max(1, Math.round(width * scale));
  const resizedH = Math.max(1, Math.round(height * scale));

  const scaledCutout = await sharp(cutout)
    .resize(resizedW, resizedH, { fit: "contain" })
    .png()
    .toBuffer();

  // Calculate centered placement
  const top = Math.round((targetH - resizedH) / 2);
  const left = Math.round((targetW - resizedW) / 2);

  // Composite over generated scene
  const composited = await sharp(params.generatedScene)
    .resize(targetW, targetH, { fit: "cover" })
    .composite([
      {
        input: scaledCutout,
        top: Math.max(0, top),
        left: Math.max(0, left),
        blend: "over",
      },
    ])
    .png()
    .toBuffer();

  return composited;
}

// ---------------------------------------------------------------------------
// Adapters: OpenAI gpt-image-1.5, Google NanoBanana & Fake
// ---------------------------------------------------------------------------

export interface ProviderConfig {
  apiKey?: string;
  fetchFn?: typeof fetch;
}

export class FakeImageProvider implements ImageProviderAdapter {
  private readonly defaultFormat: "png" | "jpeg" = "png";

  async generateSceneVariants(input: GenerateSceneInput): Promise<GeneratedVariantResult[]> {
    const count = input.count ?? 1;
    const results: GeneratedVariantResult[] = [];
    const size = input.size || "1024x1024";
    const [w, h] = size.split("x").map(Number);
    const width = w || 1024;
    const height = h || 1024;

    for (let i = 0; i < count; i++) {
      // Deterministically create a styled scene buffer
      const svg = `
        <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
          <rect width="${width}" height="${height}" fill="#F4F1EC"/>
          <circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 3}" fill="#E0DCD3"/>
          <text x="${width / 2}" y="${height / 2}" font-family="sans-serif" font-size="28" fill="#18181B" text-anchor="middle">
            Fake Scene Variant ${i + 1}
          </text>
        </svg>
      `;

      let sceneBuffer = await sharp(Buffer.from(svg)).png().toBuffer();

      if (input.strictProductLock && input.referenceImage) {
        sceneBuffer = await applyStrictProductLock({
          referenceImage: input.referenceImage,
          generatedScene: sceneBuffer,
          targetWidth: width,
          targetHeight: height,
        });
      }

      results.push({
        buffer: sceneBuffer,
        provider: input.provider,
        modelId: "fake-image-1",
        width,
        height,
        format: this.defaultFormat,
        prompt: input.prompt,
        presetKey: input.presetKey ?? null,
        strictProductLock: Boolean(input.strictProductLock),
        estimatedUsdCost: PROVIDER_UNIT_COSTS[input.provider] ?? 0.04,
      });
    }

    return results;
  }
}

export class OpenAiImageProvider implements ImageProviderAdapter {
  private readonly apiKey: string;
  private readonly fetchFn: typeof fetch;
  private readonly modelId: string;

  constructor(config: ProviderConfig & { modelId?: string } = {}) {
    this.apiKey = config.apiKey || process.env.OPENAI_API_KEY || "";
    this.fetchFn = config.fetchFn || fetch;
    const rawModel = (config.modelId || process.env.OPENAI_IMAGE_MODEL || "").trim();
    this.modelId =
      !rawModel || RETIRED_OPENAI_IMAGE_MODELS.has(rawModel)
        ? DEFAULT_OPENAI_IMAGE_MODEL
        : rawModel;
  }

  async generateSceneVariants(input: GenerateSceneInput): Promise<GeneratedVariantResult[]> {
    const count = input.count ?? 1;
    const results: GeneratedVariantResult[] = [];
    const size = input.size || "1024x1024";

    // Transcode reference image(s) to PNG so JPEGs from suppliers (e.g. AliExpress)
    // don't cause OpenAI /v1/images/edits HTTP 400 errors
    const extraInputs = (input.additionalReferenceImages ?? []).slice(0, 2);
    const pngReferences = await Promise.all(
      [input.referenceImage, ...extraInputs.map((item) => item.buffer)].map((buf) =>
        sharp(buf).png().toBuffer()
      )
    );

    // OpenAI /v1/images/edits endpoint
    const url = "https://api.openai.com/v1/images/edits";
    const signal = providerDeadline();

    for (let i = 0; i < count; i++) {
      const formData = new FormData();
      if (this.modelId.startsWith("gpt-image") && pngReferences.length > 1) {
        for (let idx = 0; idx < pngReferences.length; idx += 1) {
          formData.append(
            "image[]",
            new Blob([pngReferences[idx]], { type: "image/png" }),
            `reference-${idx}.png`
          );
        }
      } else {
        formData.append(
          "image",
          new Blob([pngReferences[0]], { type: "image/png" }),
          "reference.png"
        );
      }
      formData.append("prompt", input.prompt);
      formData.append("model", this.modelId);
      formData.append("size", size);
      if (!this.modelId.startsWith("gpt-image")) {
        formData.append("response_format", "b64_json");
      }

      if (input.mask) {
        formData.append(
          "mask",
          new Blob([input.mask], { type: "image/png" }),
          "mask.png"
        );
      }

      let json: { data?: Array<{ b64_json?: string }> };
      try {
        const res = await this.fetchFn(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: formData,
          signal,
        });

        if (!res.ok) {
          const errorText = await res.text();
          throw toImageProviderError("OpenAI image", res.status, errorText);
        }

        json = await res.json();
      } catch (err) {
        if (err instanceof ImageProviderError) throw err;
        // Out of time: keep the renders already paid for.
        if (isProviderTimeout(err) && results.length > 0) break;
        if (isProviderTimeout(err)) {
          throw new ImageProviderError(
            504,
            "OpenAI image request timed out. Try generating one scene at a time."
          );
        }
        throw describeProviderError(err, "OpenAI image");
      }
      const b64 = json.data?.[0]?.b64_json;
      if (!b64) {
        throw new Error("OpenAI image generation returned empty data");
      }

      let buffer = Buffer.from(b64, "base64");

      if (input.strictProductLock && input.referenceImage) {
        buffer = await applyStrictProductLock({
          referenceImage: input.referenceImage,
          generatedScene: buffer,
          targetWidth: 1024,
          targetHeight: 1024,
        });
      }

      const meta = await sharp(buffer).metadata();

      results.push({
        buffer,
        provider: "openai-gpt-image",
        modelId: this.modelId,
        width: meta.width || 1024,
        height: meta.height || 1024,
        format: (meta.format as "png" | "jpeg" | "webp") || "png",
        prompt: input.prompt,
        presetKey: input.presetKey ?? null,
        strictProductLock: Boolean(input.strictProductLock),
        estimatedUsdCost: PROVIDER_UNIT_COSTS["openai-gpt-image"],
      });
    }

    return results;
  }
}

export class GoogleNanoBananaProvider implements ImageProviderAdapter {
  private readonly apiKey: string;
  private readonly fetchFn: typeof fetch;
  private readonly modelId: string;

  constructor(config: ProviderConfig & { modelId?: string } = {}) {
    this.apiKey =
      config.apiKey ||
      process.env.GEMINI_IMAGE_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      "";
    this.fetchFn = config.fetchFn || fetch;
    this.modelId = config.modelId || "gemini-2.5-flash-image";
  }

  async generateSceneVariants(input: GenerateSceneInput): Promise<GeneratedVariantResult[]> {
    const count = input.count ?? 1;
    const results: GeneratedVariantResult[] = [];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelId}:generateContent?key=${this.apiKey}`;

    const extraInputs = (input.additionalReferenceImages ?? []).slice(0, 2);
    const imageParts = [
      {
        inlineData: {
          mimeType: input.referenceMimeType || "image/png",
          data: input.referenceImage.toString("base64"),
        },
      },
      ...extraInputs.map((item) => ({
        inlineData: {
          mimeType: item.mimeType || "image/png",
          data: item.buffer.toString("base64"),
        },
      })),
    ];
    const signal = providerDeadline();

    for (let i = 0; i < count; i++) {
      const payload = {
        contents: [
          {
            parts: [
              ...imageParts,
              {
                text: input.prompt,
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ["IMAGE"],
        },
      };

      let json: {
        candidates?: Array<{
          content?: { parts?: Array<{ inlineData?: { data?: string } }> };
        }>;
      };
      try {
        const res = await this.fetchFn(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          signal,
        });

        if (!res.ok) {
          const errorText = await res.text();
          throw toImageProviderError("Google NanoBanana", res.status, errorText);
        }

        json = await res.json();
      } catch (err) {
        if (err instanceof ImageProviderError) throw err;
        // Out of time: keep the renders already paid for.
        if (isProviderTimeout(err) && results.length > 0) break;
        if (isProviderTimeout(err)) {
          throw new ImageProviderError(
            504,
            "Google NanoBanana request timed out. Try generating one scene at a time."
          );
        }
        throw describeProviderError(err, "Google NanoBanana");
      }
      const part = json.candidates?.[0]?.content?.parts?.[0];
      const b64 = part?.inlineData?.data;
      if (!b64) {
        throw new Error("Google NanoBanana returned empty image part");
      }

      let buffer = Buffer.from(b64, "base64");

      if (input.strictProductLock && input.referenceImage) {
        buffer = await applyStrictProductLock({
          referenceImage: input.referenceImage,
          generatedScene: buffer,
          targetWidth: 1024,
          targetHeight: 1024,
        });
      }

      const meta = await sharp(buffer).metadata();

      results.push({
        buffer,
        provider: "google-nanobanana",
        modelId: this.modelId,
        width: meta.width || 1024,
        height: meta.height || 1024,
        format: (meta.format as "png" | "jpeg" | "webp") || "png",
        prompt: input.prompt,
        presetKey: input.presetKey ?? null,
        strictProductLock: Boolean(input.strictProductLock),
        estimatedUsdCost: PROVIDER_UNIT_COSTS["google-nanobanana"],
      });
    }

    return results;
  }
}

// ---------------------------------------------------------------------------
// Provider Factory & Testing Override
// ---------------------------------------------------------------------------

let testAdapter: ImageProviderAdapter | null = null;

export function setImageProviderForTesting(adapter: ImageProviderAdapter | null): void {
  testAdapter = adapter;
}

export function getImageProvider(providerId: ImageProviderId): ImageProviderAdapter {
  if (testAdapter) {
    return testAdapter;
  }

  const isDevOrTest = process.env.NODE_ENV !== "production";
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY);
  const hasGeminiKey = Boolean(
    process.env.GEMINI_IMAGE_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY
  );

  // Fall back gracefully to FakeImageProvider when offline / missing API keys
  if (providerId === "openai-gpt-image") {
    if (!hasOpenAiKey || (isDevOrTest && !process.env.OPENAI_API_KEY)) {
      if (process.env.NODE_ENV !== "test") {
        console.info(
          `[image-provider] OPENAI_API_KEY is not configured. Falling back to FakeImageProvider for offline/dev generation.`
        );
      }
      return new FakeImageProvider();
    }
    return new OpenAiImageProvider();
  }

  if (providerId === "google-nanobanana") {
    if (!hasGeminiKey) {
      if (process.env.NODE_ENV !== "test") {
        console.info(
          `[image-provider] GEMINI_IMAGE_API_KEY / GEMINI_API_KEY is not configured. Falling back to FakeImageProvider for offline/dev generation.`
        );
      }
      return new FakeImageProvider();
    }
    return new GoogleNanoBananaProvider();
  }

  return new FakeImageProvider();
}
