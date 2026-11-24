import { afterEach, describe, expect, it } from "vitest";
import {
  calculateTokenUsdCost,
  getCreditsPerUsd,
  getGeminiCopyModel,
  usdToCredits,
} from "@/lib/ai-usage-pricing";

describe("ai usage pricing", () => {
  const savedModel = process.env.GEMINI_COPY_MODEL;
  const savedScale = process.env.CREDITS_PER_USD;

  afterEach(() => {
    if (savedModel === undefined) delete process.env.GEMINI_COPY_MODEL;
    else process.env.GEMINI_COPY_MODEL = savedModel;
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
});
