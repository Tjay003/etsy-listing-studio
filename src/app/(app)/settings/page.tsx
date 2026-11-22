import { requireAppSession } from "@/lib/app-session";
import { getDiscordConfig } from "@/services/discord-service";
import { getUserProfile, type UserProfile } from "@/services/user-profile-service";
import { listWorkerTokens, type WorkerTokenRecord } from "@/services/worker-token-service";
import SettingsClient from "./settings-client";

export default async function SettingsPage() {
  const { db, user, workspace } = await requireAppSession();

  let profile: UserProfile | null = null;
  try {
    profile = await getUserProfile(db, user.id);
  } catch {
    profile = null;
  }

  let tokens: WorkerTokenRecord[] = [];
  try {
    tokens = await listWorkerTokens(db, workspace.id);
  } catch {
    tokens = [];
  }

  const discordConfig = getDiscordConfig();

  return (
    <SettingsClient
      userEmail={user.email}
      workspace={workspace}
      profile={profile}
      initialTokens={tokens}
      discordInviteUrl={discordConfig.inviteUrl}
    />
  );
}
