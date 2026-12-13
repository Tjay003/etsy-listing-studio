export interface TokenRatePerMillion {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

export interface TokenUsageInput {
  promptTokens: number;
  outputTokens: number;
  thinkingTokens?: number;
}

const DEFAULT_GEMINI_COPY_MODEL = "gemini-2.5-flash";
export const DEFAULT_CREDITS_PER_USD = 1000;

/**
 * USD pricing per 1M tokens for supported cloud copywriting models.
 * Thinking/reasoning tokens are billed at the output token rate.
 */
const MODEL_TOKEN_RATES: Record<string, TokenRatePerMillion> = {
  "gemini-2.5-flash": { inputUsdPer1M: 0.3, outputUsdPer1M: 2.5 },
  "gemini-2.5-flash-preview": { inputUsdPer1M: 0.3, outputUsdPer1M: 2.5 },
  "gemini-3-flash-preview": { inputUsdPer1M: 0.5, outputUsdPer1M: 3.0 },
  "gemini-3.5-flash-lite": { inputUsdPer1M: 0.3, outputUsdPer1M: 2.5 },
  "gemini-2.5-pro": { inputUsdPer1M: 1.25, outputUsdPer1M: 10.0 },
  "gpt-4.1-mini": { inputUsdPer1M: 0.4, outputUsdPer1M: 1.6 },
  "gpt-4.1": { inputUsdPer1M: 2.0, outputUsdPer1M: 8.0 },
};

const FALLBACK_FLASH_RATE: TokenRatePerMillion = {
  inputUsdPer1M: 0.5,
  outputUsdPer1M: 3.0,
};

export function getGeminiCopyModel(): string {
  return process.env.GEMINI_COPY_MODEL?.trim() || DEFAULT_GEMINI_COPY_MODEL;
}

export function getGeminiScenePromptModel(): string {
  return process.env.GEMINI_SCENE_PROMPT_MODEL?.trim() || getGeminiCopyModel();
}

export function getCreditsPerUsd(): number {
  const raw = Number(process.env.CREDITS_PER_USD);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CREDITS_PER_USD;
}

export function getModelTokenRates(model: string): TokenRatePerMillion {
  const normalized = model.trim().toLowerCase();
  return MODEL_TOKEN_RATES[normalized] ?? FALLBACK_FLASH_RATE;
}

export function calculateTokenUsdCost(
  model: string,
  usage: TokenUsageInput
): number {
  const rates = getModelTokenRates(model);
  const prompt = Math.max(0, usage.promptTokens || 0);
  const output = Math.max(0, usage.outputTokens || 0);
  const thinking = Math.max(0, usage.thinkingTokens || 0);

  const inputCost = (prompt / 1_000_000) * rates.inputUsdPer1M;
  const outputCost = ((output + thinking) / 1_000_000) * rates.outputUsdPer1M;
  return Number((inputCost + outputCost).toFixed(6));
}

export type ImageProviderId = "openai-gpt-image" | "google-nanobanana";

/** USD cost per generated scene image, by provider. */
export const PROVIDER_UNIT_COSTS: Record<ImageProviderId, number> = {
  "openai-gpt-image": 0.041,
  "google-nanobanana": 0.039,
};

/**
 * Credits for `count` scenes on `provider` (reservation estimate and actual charge).
 * Client components must pass `creditsPerUsd` (from the server): the default
 * reads the server-only CREDITS_PER_USD env var.
 */
export function estimateSceneCredits(
  count: number,
  provider: ImageProviderId = "openai-gpt-image",
  creditsPerUsd: number = getCreditsPerUsd()
): number {
  const scenes = Math.max(0, Math.floor(count));
  if (scenes === 0) return 0;
  return usdToCredits(scenes * (PROVIDER_UNIT_COSTS[provider] ?? 0.041), creditsPerUsd);
}

/**
 * Worst-case token usage for one Cloud vision text call (copy or scene-prompt
 * planning): prompt + images in, JSON listing/pack plus thinking out. The
 * reservation ceiling for a model is this usage priced at that model's rates.
 */
export const CLOUD_TEXT_CALL_TOKEN_CEILING: TokenUsageInput = {
  promptTokens: 20_000,
  outputTokens: 8_000,
};

/** Credits to reserve before one Cloud vision text call on `model`. */
export function estimateCloudTextCallCeilingCredits(model: string): number {
  return usdToCredits(calculateTokenUsdCost(model, CLOUD_TEXT_CALL_TOKEN_CEILING));
}

/** Ceiling across the models a Cloud copy/planning call may fall back between. */
export function estimateCloudTextCallCredits(): number {
  const openAiModel = process.env.OPENAI_COPY_MODEL || "gpt-4.1-mini";
  return Math.max(
    estimateCloudTextCallCeilingCredits(getGeminiCopyModel()),
    estimateCloudTextCallCeilingCredits(openAiModel)
  );
}

/** Ceiling for a Cloud scene-prompt planning call (uses GEMINI_SCENE_PROMPT_MODEL when set). */
export function estimateCloudScenePromptCallCredits(): number {
  return Math.max(
    estimateCloudTextCallCeilingCredits(getGeminiScenePromptModel()),
    estimateCloudTextCallCeilingCredits(process.env.OPENAI_COPY_MODEL || "gpt-4.1-mini")
  );
}

/**
 * Credits one product needs on hand for a Cloud batch run: the copy ceiling,
 * plus (when scenes run) the planning ceiling and one render per scene slot.
 * Server-only (reads model and pricing env vars); pass the result to clients.
 */
export function estimateCloudBatchCreditsPerProduct(
  sceneCount: number,
  provider: ImageProviderId = "openai-gpt-image"
): number {
  const copy = estimateCloudTextCallCredits();
  if (sceneCount <= 0) return copy;
  return copy + estimateCloudScenePromptCallCredits() + sceneCount * estimateSceneCredits(1, provider);
}

/**
 * Reservation ceiling estimate per product for Cloud Copy + Scene Prompts
 * without AI image rendering (copy ceiling + prompt-planning ceiling).
 */
export function estimateCloudPromptsBatchCreditsPerProduct(): number {
  return estimateCloudTextCallCredits() + estimateCloudScenePromptCallCredits();
}

/**
 * Converts actual provider USD cost into integer credits.
 * Always rounds up and enforces a minimum of 1 credit per cloud call.
 */
export function usdToCredits(usdCost: number, creditsPerUsd: number = getCreditsPerUsd()): number {
  if (!Number.isFinite(usdCost) || usdCost <= 0) {
    return 1;
  }
  return Math.max(1, Math.ceil(usdCost * creditsPerUsd));
}
