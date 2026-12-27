import { Suspense } from "react";
import { requireAppSession } from "@/lib/app-session";
import { GOOGLE_APPS_SCRIPT_TEMPLATE } from "@/lib/export/google-apps-script-template";
import { loadSheetsProducts } from "@/services/product-status-service";
import { RouteLoadingSkeleton } from "../_components/route-loading-skeleton";
import { SheetsClientView } from "./sheets-client";

export const dynamic = "force-dynamic";

export default function SheetsPage() {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/sheets" />}>
      <SheetsContent />
    </Suspense>
  );
}

async function SheetsContent() {
  const { db, workspace, shopProfiles, activeShop } = await requireAppSession();

  // Each product carries its own draft and scenes, so nothing drops past PostgREST's 1,000-row cap.
  const enrichedProducts = await loadSheetsProducts(db, workspace.id);

  return (
    <SheetsClientView
      workspaceId={workspace.id}
      shopProfiles={shopProfiles}
      initialActiveShopId={activeShop.id}
      products={enrichedProducts as unknown as Parameters<typeof SheetsClientView>[0]["products"]}
      scriptTemplate={GOOGLE_APPS_SCRIPT_TEMPLATE}
    />
  );
}
