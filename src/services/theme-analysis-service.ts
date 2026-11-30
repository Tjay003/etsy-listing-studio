import type { Db } from "./errors";
import { reserveCloudTextCallCredits } from "./copywriting-service";
import {
  getCreditSettlementDb,
  releaseReservation,
  settleReservation,
} from "./credit-wallet-service";
import { calculateTokenUsdCost, getGeminiCopyModel, usdToCredits } from "@/lib/ai-usage-pricing";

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

const PROVIDER_TIMEOUT_MS = 120_000;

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

async function callOpenAi(key: string, images: InspoImage[]): Promise<{ rawText: string; usage: CallUsage }> {
  const model = process.env.OPENAI_COPY_MODEL || "gpt-4.1-mini";
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    body: JSON.stringify({
      model,
      temperature: 0.4,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: THEME_INSTRUCTION },
            ...images.map((img) => ({
              type: "image_url",
              image_url: { url: `data:${img.mimeType};base64,${img.buffer.toString("base64")}` },
            })),
          ],
        },
      ],
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI theme analysis failed (${res.status}): ${errText.slice(0, 300)}`);
  }
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  return {
    rawText: json.choices?.[0]?.message?.content || "",
    usage: {
      model,
      promptTokens: Number(json.usage?.prompt_tokens ?? 0),
      outputTokens: Number(json.usage?.completion_tokens ?? 0),
      thinkingTokens: 0,
    },
  };
}

async function callGemini(key: string, images: InspoImage[]): Promise<{ rawText: string; usage: CallUsage }> {
  const model = getGeminiCopyModel();
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: THEME_INSTRUCTION },
              ...images.map((img) => ({
                inline_data: { mime_type: img.mimeType, data: img.buffer.toString("base64") },
              })),
            ],
          },
        ],
        generationConfig: { temperature: 0.4, responseMimeType: "application/json" },
      }),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini theme analysis failed (${res.status}): ${errText.slice(0, 300)}`);
  }
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
  return {
    rawText: json.candidates?.[0]?.content?.parts?.[0]?.text || "",
    usage: {
      model,
      promptTokens: Number(json.usageMetadata?.promptTokenCount ?? 0),
      outputTokens: Number(json.usageMetadata?.candidatesTokenCount ?? 0),
      thinkingTokens: Number(json.usageMetadata?.thoughtsTokenCount ?? 0),
    },
  };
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
    const result = openaiKey ? await callOpenAi(openaiKey, images) : await callGemini(geminiKey!, images);
    usage = result.usage;
    theme = parseTheme(result.rawText);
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
