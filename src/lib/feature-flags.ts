export interface AiCapabilities {
  scenesEnabled: boolean;
  openaiScenesEnabled: boolean;
  nanobananaScenesEnabled: boolean;
  copywritingApiEnabled: boolean;
}

/**
 * Returns true only when BILLING_ENABLED="true".
 * Defaults to false (Billing-Free Mode) when unset.
 */
export function isBillingEnabled(): boolean {
  return process.env.BILLING_ENABLED === "true";
}

/**
 * Inspects environment variables to determine which AI capabilities are enabled.
 * GEMINI_API_KEY / GOOGLE_API_KEY alone enables cloud (`direct_api`) copywriting.
 * Scene image generation requires OPENAI_API_KEY, GEMINI_IMAGE_API_KEY,
 * AI_SCENES_ENABLED="true" (with a Gemini key), or ENABLE_MOCK_SCENES="true".
 */
export function getAiCapabilities(): AiCapabilities {
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY?.trim());
  const hasGeminiKey = Boolean(
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()
  );
  const hasGeminiImageKey = Boolean(process.env.GEMINI_IMAGE_API_KEY?.trim());
  const explicitScenesEnabled = process.env.AI_SCENES_ENABLED === "true";
  const mockScenesEnabled = process.env.ENABLE_MOCK_SCENES === "true";

  const openaiScenesEnabled = hasOpenAiKey || mockScenesEnabled;
  const nanobananaScenesEnabled =
    hasGeminiImageKey ||
    (explicitScenesEnabled && hasGeminiKey) ||
    mockScenesEnabled;
  const scenesEnabled = openaiScenesEnabled || nanobananaScenesEnabled;
  const copywritingApiEnabled = hasOpenAiKey || hasGeminiKey;

  return {
    scenesEnabled,
    openaiScenesEnabled,
    nanobananaScenesEnabled,
    copywritingApiEnabled,
  };
}
