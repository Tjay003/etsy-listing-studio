import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDiscordConfig,
  postDiscordAnnouncement,
} from "@/services/discord-service";

const ENV_KEYS = [
  "DISCORD_INVITE_URL",
  "DISCORD_GUILD_ID",
  "DISCORD_ANNOUNCEMENT_WEBHOOK_URL",
] as const;

describe("discord-service", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  describe("getDiscordConfig", () => {
    it("returns null/false values when env vars are unset", () => {
      expect(getDiscordConfig()).toEqual({
        inviteUrl: null,
        guildId: null,
        webhookConfigured: false,
      });
    });

    it("treats whitespace-only env vars as unset", () => {
      process.env.DISCORD_INVITE_URL = "   ";
      process.env.DISCORD_GUILD_ID = "";
      process.env.DISCORD_ANNOUNCEMENT_WEBHOOK_URL = "  \t ";

      expect(getDiscordConfig()).toEqual({
        inviteUrl: null,
        guildId: null,
        webhookConfigured: false,
      });
    });

    it("returns trimmed values and webhookConfigured=true when env vars are set", () => {
      process.env.DISCORD_INVITE_URL = "  https://discord.gg/example  ";
      process.env.DISCORD_GUILD_ID = " 1234567890 ";
      process.env.DISCORD_ANNOUNCEMENT_WEBHOOK_URL =
        " https://discord.com/api/webhooks/123/abc ";

      expect(getDiscordConfig()).toEqual({
        inviteUrl: "https://discord.gg/example",
        guildId: "1234567890",
        webhookConfigured: true,
      });
    });
  });

  describe("postDiscordAnnouncement", () => {
    it("skips fetch and returns webhook_not_configured when webhook URL is unset", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      const result = await postDiscordAnnouncement({
        title: "Release v1.0",
        message: "Now live!",
      });

      expect(result).toEqual({
        sent: false,
        reason: "webhook_not_configured",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("sends POST request with embed payload when webhook URL is set", async () => {
      process.env.DISCORD_ANNOUNCEMENT_WEBHOOK_URL =
        "https://discord.com/api/webhooks/123/abc";

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response(null, { status: 204 }));

      const result = await postDiscordAnnouncement({
        title: "Release v1.0",
        message: "Cloud launch is live.",
        url: "https://example.com/changelog",
      });

      expect(result).toEqual({
        sent: true,
        status: 204,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        "https://discord.com/api/webhooks/123/abc",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            embeds: [
              {
                title: "Release v1.0",
                description: "Cloud launch is live.",
                url: "https://example.com/changelog",
              },
            ],
          }),
        },
      );
    });

    it("returns sent=false with status when webhook responds with non-ok status", async () => {
      process.env.DISCORD_ANNOUNCEMENT_WEBHOOK_URL =
        "https://discord.com/api/webhooks/123/abc";

      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("Bad Request", { status: 400 }),
      );

      const result = await postDiscordAnnouncement({
        title: "Test",
        message: "Test message",
      });

      expect(result).toEqual({
        sent: false,
        status: 400,
      });
    });
  });
});
