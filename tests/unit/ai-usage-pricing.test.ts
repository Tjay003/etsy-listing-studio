import { afterEach, describe, expect, it } from "vitest";
import {
  calculateTokenUsdCost,
  estimateCloudBatchCreditsPerProduct,
  estimateCloudPromptsBatchCreditsPerProduct,
  estimateCloudTextCallCeilingCredits,
  estimateSceneCredits,
  getCreditsPerUsd,
  getGeminiCopyModel,
  getGeminiScenePromptModel,
  usdToCredits,
} from "@/lib/ai-usage-pricing";

describe("ai usage pricing", () => {
  const savedModel = process.env.GEMINI_COPY_MODEL;
  const savedPromptModel = process.env.GEMINI_SCENE_PROMPT_MODEL;
  const savedScale = process.env.CREDITS_PER_USD;

  afterEach(() => {
    if (savedModel === undefined) delete process.env.GEMINI_COPY_MODEL;
    else process.env.GEMINI_COPY_MODEL = savedModel;
    if (savedPromptModel === undefined) delete process.env.GEMINI_SCENE_PROMPT_MODEL;
    else process.env.GEMINI_SCENE_PROMPT_MODEL = savedPromptModel;
    if (savedScale === undefined) delete process.env.CREDITS_PER_USD;
    else process.env.CREDITS_PER_USD = savedScale;
  });

  it("defaults to gemini-2.5-flash and 1000 credits per USD", () => {
    delete process.env.GEMINI_COPY_MODEL;
    delete process.env.CREDITS_PER_USD;
    expect(getGeminiCopyModel()).toBe("gemini-2.5-flash");
    expect(getCreditsPerUsd()).toBe(1000);
  });

  it("respects GEMINI_COPY_MODEL and CREDITS_PER_USD overrides", () => {
    process.env.GEMINI_COPY_MODEL = "gemini-3-flash-preview";
    process.env.CREDITS_PER_USD = "2000";
    expect(getGeminiCopyModel()).toBe("gemini-3-flash-preview");
    expect(getCreditsPerUsd()).toBe(2000);
  });

  it("calculates token USD cost including thinking tokens at output rate", () => {
    const cost = calculateTokenUsdCost("gemini-2.5-flash", {
      promptTokens: 10_000, // 0.01M * $0.30 = $0.003
      outputTokens: 1_000, // 0.001M * $2.50 = $0.0025
      thinkingTokens: 1_000, // 0.001M * $2.50 = $0.0025
    });
    expect(cost).toBeCloseTo(0.008, 6);
    expect(usdToCredits(cost)).toBe(8);
  });

  it("scales proportionally for heavier models and clamps minimum to 1 credit", () => {
    const flashCost = calculateTokenUsdCost("gemini-2.5-flash", {
      promptTokens: 5_000,
      outputTokens: 1_000,
    });
    const proCost = calculateTokenUsdCost("gemini-2.5-pro", {
      promptTokens: 5_000,
      outputTokens: 1_000,
    });
    expect(proCost).toBeGreaterThan(flashCost);
    expect(usdToCredits(0.0001)).toBe(1);
    expect(usdToCredits(0)).toBe(1);
    expect(usdToCredits(0.041)).toBe(41);
  });
  it("prices reservation ceilings per model and scenes per provider", () => {
    delete process.env.CREDITS_PER_USD;
    // 20k in + 8k out: flash $0.006 + $0.020 = 26 cr; pro $0.025 + $0.080 = 105 cr
    expect(estimateCloudTextCallCeilingCredits("gemini-2.5-flash")).toBe(26);
    expect(estimateCloudTextCallCeilingCredits("gemini-2.5-pro")).toBe(105);
    // 3 x $0.041 = $0.123 -> 123 cr; 2 x $0.039 -> 78 cr; 0 scenes -> 0
    expect(estimateSceneCredits(3, "openai-gpt-image")).toBe(123);
    expect(estimateSceneCredits(2, "google-nanobanana")).toBe(78);
    expect(estimateSceneCredits(0)).toBe(0);
    expect(estimateCloudPromptsBatchCreditsPerProduct()).toBe(52);
    expect(estimateCloudBatchCreditsPerProduct(4)).toBe(216);
  });

  it("uses GEMINI_SCENE_PROMPT_MODEL independently from GEMINI_COPY_MODEL when set", () => {
    delete process.env.GEMINI_COPY_MODEL;
    delete process.env.GEMINI_SCENE_PROMPT_MODEL;
    expect(getGeminiScenePromptModel()).toBe("gemini-2.5-flash");

    process.env.GEMINI_SCENE_PROMPT_MODEL = "gemini-2.5-pro";
    expect(getGeminiCopyModel()).toBe("gemini-2.5-flash");
    expect(getGeminiScenePromptModel()).toBe("gemini-2.5-pro");
    // 26 (copy flash) + 105 (prompt pro) = 131
    expect(estimateCloudPromptsBatchCreditsPerProduct()).toBe(131);
  });
});

describe("client-safe scene estimates", () => {
  const saved = process.env.CREDITS_PER_USD;
  afterEach(() => {
    if (saved === undefined) delete process.env.CREDITS_PER_USD;
    else process.env.CREDITS_PER_USD = saved;
  });

  it("uses the server-provided creditsPerUsd instead of the env var", () => {
    // In the browser CREDITS_PER_USD is undefined; the server passes its value as a prop.
    process.env.CREDITS_PER_USD = "1";
    expect(estimateSceneCredits(2, "openai-gpt-image", 500)).toBe(41);
    expect(usdToCredits(0.02, 500)).toBe(10);
  });
});
