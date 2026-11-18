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
 * Scene generation is enabled when OPENAI_API_KEY, GEMINI_API_KEY/GOOGLE_API_KEY,
 * or ENABLE_MOCK_SCENES="true" is set.
 */
export function getAiCapabilities(): AiCapabilities {
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY?.trim());
  const hasGeminiKey = Boolean(
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()
  );
  const mockScenesEnabled = process.env.ENABLE_MOCK_SCENES === "true";

  const openaiScenesEnabled = hasOpenAiKey || mockScenesEnabled;
  const nanobananaScenesEnabled = hasGeminiKey || mockScenesEnabled;
  const scenesEnabled = hasOpenAiKey || hasGeminiKey || mockScenesEnabled;
  const copywritingApiEnabled = hasOpenAiKey || hasGeminiKey;

  return {
    scenesEnabled,
    openaiScenesEnabled,
    nanobananaScenesEnabled,
    copywritingApiEnabled,
  };
}
