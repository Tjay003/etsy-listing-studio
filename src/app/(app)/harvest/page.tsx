import { requireAppSession } from "@/lib/app-session";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import { HarvestClientView } from "./harvest-client";

export const dynamic = "force-dynamic";

export default async function HarvestPage() {
  const { workspace, activeShop } = await requireAppSession();
  const billingEnabled = isBillingEnabled();
  const aiCapabilities = getAiCapabilities();

  return (
    <HarvestClientView
      workspaceId={workspace.id}
      shopProfileId={activeShop.id}
      nextItemNumber={activeShop.next_item_number}
      billingEnabled={billingEnabled}
      scenesEnabled={aiCapabilities.scenesEnabled}
    />
  );
}
