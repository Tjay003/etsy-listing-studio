import { Suspense } from "react";
import { requireAppSession } from "@/lib/app-session";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import { RouteLoadingSkeleton } from "../_components/route-loading-skeleton";
import { HarvestClientView } from "./harvest-client";

export const dynamic = "force-dynamic";

export default function HarvestPage() {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/harvest" />}>
      <HarvestContent />
    </Suspense>
  );
}

async function HarvestContent() {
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
