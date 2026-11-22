import type { User } from "@supabase/supabase-js";
import { isBillingEnabled } from "@/lib/feature-flags";
import type { Db } from "./errors";

export interface DiscordProfile {
  discord_id: string;
  discord_username: string | null;
  discord_avatar_url: string | null;
}

export interface UserProfile extends DiscordProfile {
  user_id: string;
  created_at: string;
  updated_at: string;
}

function pickString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

/**
 * Extracts Discord identity metadata from a Supabase Auth user when Discord
 * is the active provider or a linked identity. Returns null otherwise.
 */
export function extractDiscordProfileFromUser(
  user: User | null | undefined
): DiscordProfile | null {
  if (!user) return null;

  const discordIdentity = user.identities?.find((i) => i.provider === "discord");
  const isDiscordUser =
    user.app_metadata?.provider === "discord" || Boolean(discordIdentity);
  if (!isDiscordUser) return null;

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const identityData = (discordIdentity?.identity_data ?? {}) as Record<string, unknown>;
  const customClaims = (meta.custom_claims ?? identityData.custom_claims) as
    | Record<string, unknown>
    | undefined;

  const discordId = pickString(
    meta.provider_id,
    meta.sub,
    identityData.provider_id,
    identityData.sub
  );
  if (!discordId) return null;

  const discordUsername = pickString(
    meta.full_name,
    customClaims?.global_name,
    meta.name,
    meta.user_name,
    identityData.full_name,
    identityData.name,
    identityData.user_name
  );
  const discordAvatarUrl = pickString(meta.avatar_url, identityData.avatar_url);

  return {
    discord_id: discordId,
    discord_username: discordUsername,
    discord_avatar_url: discordAvatarUrl,
  };
}

/**
 * Upserts public.user_profiles once on login when Discord metadata is present.
 * Skips the database write for non-Discord users.
 */
export async function syncUserProfileOnLogin(
  db: Db,
  user: User
): Promise<DiscordProfile | null> {
  const profile = extractDiscordProfileFromUser(user);
  if (!profile) return null;

  const { error } = await db.from("user_profiles").upsert(
    {
      user_id: user.id,
      ...profile,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );
  if (error) throw new Error(error.message);

  return profile;
}

/** Fetches the stored user_profiles row for a user, or null if none exists. */
export async function getUserProfile(
  db: Db,
  userId: string
): Promise<UserProfile | null> {
  const { data, error } = await db
    .from("user_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);

  return (data as UserProfile | null) ?? null;
}

/** Returns the post-authentication landing path based on billing mode. */
export function getPostSignInPath(origin?: string): string {
  const path = isBillingEnabled() ? "/credits" : "/catalog";
  return origin ? `${origin}${path}` : path;
}
