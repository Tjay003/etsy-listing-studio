import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import type { Db } from "@/services/errors";
import {
  extractDiscordProfileFromUser,
  getPostSignInPath,
  getUserProfile,
  syncUserProfileOnLogin,
} from "@/services/user-profile-service";

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-123",
    app_metadata: {},
    user_metadata: {},
    aud: "authenticated",
    created_at: "2026-11-22T00:00:00Z",
    ...overrides,
  };
}

describe("user-profile-service", () => {
  const savedBillingEnabled = process.env.BILLING_ENABLED;

  beforeEach(() => {
    delete process.env.BILLING_ENABLED;
  });

  afterEach(() => {
    if (savedBillingEnabled === undefined) {
      delete process.env.BILLING_ENABLED;
    } else {
      process.env.BILLING_ENABLED = savedBillingEnabled;
    }
  });

  describe("extractDiscordProfileFromUser", () => {
    it("returns null for null/undefined user or non-discord provider", () => {
      expect(extractDiscordProfileFromUser(null)).toBeNull();
      expect(extractDiscordProfileFromUser(undefined)).toBeNull();
      expect(
        extractDiscordProfileFromUser(
          makeUser({
            app_metadata: { provider: "email" },
            user_metadata: { full_name: "Email User" },
          })
        )
      ).toBeNull();
    });

    it("returns null when discord provider has no provider_id or sub", () => {
      expect(
        extractDiscordProfileFromUser(
          makeUser({
            app_metadata: { provider: "discord" },
            user_metadata: { full_name: "No Id" },
          })
        )
      ).toBeNull();
    });

    it("extracts profile from primary discord user_metadata", () => {
      const user = makeUser({
        app_metadata: { provider: "discord" },
        user_metadata: {
          provider_id: "987654321",
          full_name: "Tyrone#0001",
          avatar_url: "https://cdn.discordapp.com/avatars/987654321/abc.png",
        },
      });

      expect(extractDiscordProfileFromUser(user)).toEqual({
        discord_id: "987654321",
        discord_username: "Tyrone#0001",
        discord_avatar_url: "https://cdn.discordapp.com/avatars/987654321/abc.png",
      });
    });

    it("detects linked discord identity and falls back to sub, custom_claims.global_name, name, and user_name", () => {
      const userWithClaims = makeUser({
        app_metadata: { provider: "email" },
        identities: [
          {
            id: "ident-1",
            user_id: "user-123",
            identity_id: "ident-1",
            provider: "discord",
            created_at: "2026-11-22T00:00:00Z",
            updated_at: "2026-11-22T00:00:00Z",
          },
        ],
        user_metadata: {
          sub: "11223344",
          custom_claims: { global_name: "StudioOwner" },
        },
      });

      expect(extractDiscordProfileFromUser(userWithClaims)).toEqual({
        discord_id: "11223344",
        discord_username: "StudioOwner",
        discord_avatar_url: null,
      });

      const userWithUserName = makeUser({
        app_metadata: { provider: "discord" },
        user_metadata: {
          sub: "55667788",
          user_name: "handle_only",
        },
      });

      expect(extractDiscordProfileFromUser(userWithUserName)).toEqual({
        discord_id: "55667788",
        discord_username: "handle_only",
        discord_avatar_url: null,
      });
    });
  });

  describe("syncUserProfileOnLogin", () => {
    it("skips upsert when user has no discord metadata", async () => {
      const from = vi.fn();
      const db = { from } as unknown as Db;

      const result = await syncUserProfileOnLogin(
        db,
        makeUser({ app_metadata: { provider: "email" } })
      );

      expect(result).toBeNull();
      expect(from).not.toHaveBeenCalled();
    });

    it("upserts user_profiles on user_id when discord metadata exists", async () => {
      const upsert = vi.fn().mockResolvedValue({ error: null });
      const from = vi.fn().mockReturnValue({ upsert });
      const db = { from } as unknown as Db;

      const user = makeUser({
        id: "user-abc",
        app_metadata: { provider: "discord" },
        user_metadata: {
          provider_id: "discord-42",
          full_name: "Maker",
          avatar_url: "https://cdn.discordapp.com/avatars/42/a.png",
        },
      });

      const result = await syncUserProfileOnLogin(db, user);

      expect(from).toHaveBeenCalledWith("user_profiles");
      expect(upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: "user-abc",
          discord_id: "discord-42",
          discord_username: "Maker",
          discord_avatar_url: "https://cdn.discordapp.com/avatars/42/a.png",
          updated_at: expect.any(String),
        }),
        { onConflict: "user_id" }
      );
      expect(result).toEqual({
        discord_id: "discord-42",
        discord_username: "Maker",
        discord_avatar_url: "https://cdn.discordapp.com/avatars/42/a.png",
      });
    });

    it("throws when upsert returns an error", async () => {
      const upsert = vi.fn().mockResolvedValue({ error: { message: "db error" } });
      const from = vi.fn().mockReturnValue({ upsert });
      const db = { from } as unknown as Db;

      const user = makeUser({
        app_metadata: { provider: "discord" },
        user_metadata: { provider_id: "discord-42" },
      });

      await expect(syncUserProfileOnLogin(db, user)).rejects.toThrow("db error");
    });
  });

  describe("getUserProfile", () => {
    it("selects user_profiles by user_id with maybeSingle", async () => {
      const profile = {
        user_id: "user-123",
        discord_id: "d-1",
        discord_username: "Maker",
        discord_avatar_url: null,
        created_at: "2026-11-22T00:00:00Z",
        updated_at: "2026-11-22T00:00:00Z",
      };
      const maybeSingle = vi.fn().mockResolvedValue({ data: profile, error: null });
      const eq = vi.fn().mockReturnValue({ maybeSingle });
      const select = vi.fn().mockReturnValue({ eq });
      const from = vi.fn().mockReturnValue({ select });
      const db = { from } as unknown as Db;

      const result = await getUserProfile(db, "user-123");

      expect(from).toHaveBeenCalledWith("user_profiles");
      expect(select).toHaveBeenCalledWith("*");
      expect(eq).toHaveBeenCalledWith("user_id", "user-123");
      expect(maybeSingle).toHaveBeenCalled();
      expect(result).toEqual(profile);
    });
  });

  describe("getPostSignInPath", () => {
    it("returns /catalog when billing is disabled and /credits when enabled", () => {
      expect(getPostSignInPath()).toBe("/catalog");

      process.env.BILLING_ENABLED = "false";
      expect(getPostSignInPath("https://studio.example.com")).toBe(
        "https://studio.example.com/catalog"
      );

      process.env.BILLING_ENABLED = "true";
      expect(getPostSignInPath()).toBe("/credits");
      expect(getPostSignInPath("https://studio.example.com")).toBe(
        "https://studio.example.com/credits"
      );
    });
  });
});
