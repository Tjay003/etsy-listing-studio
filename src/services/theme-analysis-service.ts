import type { Db } from "./errors";
import { reserveCloudTextCallCredits } from "./copywriting-service";
import {
  getCreditSettlementDb,
  releaseReservation,
  settleReservation,
} from "./credit-wallet-service";
import { calculateTokenUsdCost, usdToCredits } from "@/lib/ai-usage-pricing";
import { describeProviderError, providerDeadline } from "@/lib/provider-timeout";
import { callGeminiVisionText, callOpenAiVisionText } from "./cloud-vision-client";

export interface InspoImage {
  buffer: Buffer;
  mimeType: string;
}

interface CallUsage {
  model: string;
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
}

const THEME_INSTRUCTION = [
  "You are an Etsy product photography art director.",
  "Inspect the attached inspiration image(s).",
  "Write a concise 2-4 line reusable Scene Design Theme description capturing:",
  "- lighting (direction, warmth, shadows)",
  "- surfaces & textures",
  "- props & styling accents",
  "- color palette, mood, and photography style",
  "CRITICAL: Do NOT mention any specific product nouns (e.g. no mug, jewelry, candle, shirt, bag) so this theme works as a reusable baseline for any product.",
  'Respond with ONLY a strict raw JSON object matching {"theme":"..."} (no markdown fences, no extra commentary).',
].join("\n");

function parseTheme(rawText: string): string {
  const trimmed = rawText.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as { theme?: unknown };
      if (typeof parsed?.theme === "string" && parsed.theme.trim()) return parsed.theme.trim();
    } catch {
      // try next candidate
    }
  }
  throw new Error("Cloud vision response did not contain a Scene Design Theme.");
}

async function analyzeWith(
  provider: "OpenAI" | "Gemini",
  key: string,
  images: InspoImage[],
  signal: AbortSignal
): Promise<{ theme: string; usage: CallUsage }> {
  const call = provider === "OpenAI" ? callOpenAiVisionText : callGeminiVisionText;
  const { text, usage } = await call(key, {
    prompt: THEME_INSTRUCTION,
    images: images.map((img) => ({ mimeType: img.mimeType, data: img.buffer.toString("base64") })),
    temperature: 0.4,
    signal,
  });
  return { theme: parseTheme(text), usage };
}

/**
 * OpenAI first, Gemini as fallback, both under one provider deadline. Throws
 * one error naming every provider that failed.
 */
async function generateTheme(
  openaiKey: string | undefined,
  geminiKey: string | undefined,
  images: InspoImage[]
): Promise<{ theme: string; usage: CallUsage }> {
  const signal = providerDeadline();
  const errors: string[] = [];
  const attempts: Array<["OpenAI" | "Gemini", string | undefined]> = [
    ["OpenAI", openaiKey],
    ["Gemini", geminiKey],
  ];
  for (const [provider, key] of attempts) {
    if (!key) continue;
    try {
      return await analyzeWith(provider, key, images, signal);
    } catch (err) {
      errors.push(`${provider}: ${(describeProviderError(err, provider) as Error).message}`);
    }
  }
  throw new Error(`Cloud theme analysis failed. ${errors.join(" | ")}`);
}

/**
 * Turns 1-4 inspiration images into a reusable Scene Design Theme with one
 * Cloud vision call (same provider path as Cloud copy). Reserves the Credit
 * Wallet ceiling first (InsufficientCreditsError when short), settles the
 * actual token cost after, and releases the hold at 0 on any failure.
 */
export async function analyzeInspoTheme(
  db: Db,
  workspaceId: string,
  images: InspoImage[]
): Promise<{ theme: string; creditsDeducted: number }> {
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)?.trim();
  if (!openaiKey && !geminiKey) {
    throw new Error("No cloud Vision API key configured (set OPENAI_API_KEY or GEMINI_API_KEY).");
  }

  const reservationId = await reserveCloudTextCallCredits(db, workspaceId);

  let theme: string;
  let usage: CallUsage;
  try {
    ({ theme, usage } = await generateTheme(openaiKey, geminiKey, images));
  } catch (err) {
    await releaseReservation(reservationId);
    throw err;
  }

  const estimatedUsdCost = calculateTokenUsdCost(usage.model, usage);
  let creditsDeducted = 0;
  try {
    const settlement = await settleReservation(getCreditSettlementDb(), reservationId, {
      actualCredits: usdToCredits(estimatedUsdCost),
      provider: usage.model,
      estimatedUsdCost,
      metadata: {
        kind: "theme_analysis",
        image_count: images.length,
        model: usage.model,
        prompt_tokens: usage.promptTokens,
        output_tokens: usage.outputTokens,
        thinking_tokens: usage.thinkingTokens,
      },
    });
    creditsDeducted = settlement.actual_deducted;
  } catch (settleErr) {
    // The theme is ready; a settlement failure must not fail the request. The hold lapses in 10 minutes.
    console.error("[theme-analysis] credit settlement failed:", settleErr);
  }

  return { theme, creditsDeducted };
}
