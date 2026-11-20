import { requireAppSession } from "@/lib/app-session";
import { isBillingEnabled } from "@/lib/feature-flags";
import { totalAvailableCredits } from "@/services/credit-wallet-service";
import AppShell from "./_components/app-shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, workspace, shopProfiles, activeShop, wallet } = await requireAppSession();
  const billingEnabled = isBillingEnabled();
  const total = totalAvailableCredits(wallet);

  return (
    <AppShell
      workspaceName={workspace.name}
      userEmail={user.email}
      shopProfiles={shopProfiles}
      activeShopId={activeShop.id}
      billingEnabled={billingEnabled}
      creditTotal={total}
    >
      {children}
    </AppShell>
  );
}
