import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";

const ENV_KEYS = [
  "BILLING_ENABLED",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "ENABLE_MOCK_SCENES",
] as const;

describe("feature-flags", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  describe("isBillingEnabled", () => {
    it("defaults to false when BILLING_ENABLED is unset", () => {
      expect(isBillingEnabled()).toBe(false);
    });

    it("returns false for non-'true' values", () => {
      process.env.BILLING_ENABLED = "false";
      expect(isBillingEnabled()).toBe(false);
      process.env.BILLING_ENABLED = "1";
      expect(isBillingEnabled()).toBe(false);
      process.env.BILLING_ENABLED = "";
      expect(isBillingEnabled()).toBe(false);
    });

    it("returns true only when BILLING_ENABLED === 'true'", () => {
      process.env.BILLING_ENABLED = "true";
      expect(isBillingEnabled()).toBe(true);
    });
  });

  describe("getAiCapabilities", () => {
    it("returns all capabilities false when no keys or mock flag are configured", () => {
      expect(getAiCapabilities()).toEqual({
        scenesEnabled: false,
        openaiScenesEnabled: false,
        nanobananaScenesEnabled: false,
        copywritingApiEnabled: false,
      });
    });

    it("treats whitespace-only keys as unset", () => {
      process.env.OPENAI_API_KEY = "   ";
      process.env.GEMINI_API_KEY = "";
      expect(getAiCapabilities()).toEqual({
        scenesEnabled: false,
        openaiScenesEnabled: false,
        nanobananaScenesEnabled: false,
        copywritingApiEnabled: false,
      });
    });

    it("enables OpenAI scenes and copywriting API when OPENAI_API_KEY is set", () => {
      process.env.OPENAI_API_KEY = "sk-test";
      expect(getAiCapabilities()).toEqual({
        scenesEnabled: true,
        openaiScenesEnabled: true,
        nanobananaScenesEnabled: false,
        copywritingApiEnabled: true,
      });
    });

    it("enables NanoBanana scenes and copywriting API when GEMINI_API_KEY or GOOGLE_API_KEY is set", () => {
      process.env.GEMINI_API_KEY = "gem-test";
      expect(getAiCapabilities()).toEqual({
        scenesEnabled: true,
        openaiScenesEnabled: false,
        nanobananaScenesEnabled: true,
        copywritingApiEnabled: true,
      });

      delete process.env.GEMINI_API_KEY;
      process.env.GOOGLE_API_KEY = "goog-test";
      expect(getAiCapabilities()).toEqual({
        scenesEnabled: true,
        openaiScenesEnabled: false,
        nanobananaScenesEnabled: true,
        copywritingApiEnabled: true,
      });
    });

    it("enables mock scenes without enabling copywritingApiEnabled when ENABLE_MOCK_SCENES=true", () => {
      process.env.ENABLE_MOCK_SCENES = "true";
      expect(getAiCapabilities()).toEqual({
        scenesEnabled: true,
        openaiScenesEnabled: true,
        nanobananaScenesEnabled: true,
        copywritingApiEnabled: false,
      });
    });
  });
});
