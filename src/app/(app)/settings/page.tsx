import { Suspense } from "react";
import { requireAppSession } from "@/lib/app-session";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import { totalAvailableCredits } from "@/services/credit-wallet-service";
import { getDiscordConfig } from "@/services/discord-service";
import { getUserProfile, type UserProfile } from "@/services/user-profile-service";
import { listWorkerTokens, type WorkerTokenRecord } from "@/services/worker-token-service";
import { RouteLoadingSkeleton } from "../_components/route-loading-skeleton";
import SettingsClient from "./settings-client";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/settings" />}>
      <SettingsContent />
    </Suspense>
  );
}

async function SettingsContent() {
  const { db, user, workspace, wallet } = await requireAppSession();

  const [profile, tokens] = await Promise.all([
    getUserProfile(db, user.id).catch(() => null as UserProfile | null),
    listWorkerTokens(db, workspace.id).catch(() => [] as WorkerTokenRecord[]),
  ]);

  const discordConfig = getDiscordConfig();
  const aiCapabilities = getAiCapabilities();

  return (
    <SettingsClient
      userEmail={user.email}
      workspace={workspace}
      profile={profile}
      initialTokens={tokens}
      discordInviteUrl={discordConfig.inviteUrl}
      creditBalance={totalAvailableCredits(wallet)}
      billingEnabled={isBillingEnabled()}
      scenesEnabled={aiCapabilities.scenesEnabled}
      cloudCopyEnabled={aiCapabilities.copywritingApiEnabled}
    />
  );
}
