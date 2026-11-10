import { requireAppSession } from "@/lib/app-session";
import { HarvestClientView } from "./harvest-client";

export const dynamic = "force-dynamic";

export default async function HarvestPage() {
  const { workspace, activeShop } = await requireAppSession();

  return (
    <HarvestClientView
      workspaceId={workspace.id}
      shopProfileId={activeShop.id}
      nextItemNumber={activeShop.next_item_number}
    />
  );
}
