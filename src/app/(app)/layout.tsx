import { requireAppSession } from "@/lib/app-session";
import { isPlatformAdminEmail } from "@/lib/admin-auth";
import { isBillingEnabled } from "@/lib/feature-flags";
import { totalAvailableCredits } from "@/services/credit-wallet-service";
import { getDiscordConfig } from "@/services/discord-service";
import { getUserProfile } from "@/services/user-profile-service";
import AppShell from "./_components/app-shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { db, user, workspace, shopProfiles, activeShop, wallet } = await requireAppSession();
  const billingEnabled = isBillingEnabled();
  const isPlatformAdmin = isPlatformAdminEmail(user.email);
  const total = totalAvailableCredits(wallet);
  const { inviteUrl: discordInviteUrl } = getDiscordConfig();
  const profile = await getUserProfile(db, user.id).catch(() => null);

  return (
    <AppShell
      workspaceName={workspace.name}
      userEmail={user.email}
      discordUsername={profile?.discord_username ?? null}
      discordAvatarUrl={profile?.discord_avatar_url ?? null}
      shopProfiles={shopProfiles}
      activeShopId={activeShop.id}
      billingEnabled={billingEnabled}
      isPlatformAdmin={isPlatformAdmin}
      creditTotal={total}
      discordInviteUrl={discordInviteUrl}
    >
      {children}
    </AppShell>
  );
}
