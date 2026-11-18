import { requireAppSession } from "@/lib/app-session";
import { isBillingEnabled } from "@/lib/feature-flags";
import { listSourceProducts } from "@/services/ingest-service";
import { CatalogClientView } from "./catalog-client";

export const dynamic = "force-dynamic";

export default async function CatalogPage({
  searchParams,
}: {
  searchParams?: { search?: string; status?: string };
}) {
  const { db, workspace, activeShop } = await requireAppSession();

  const currentStatus = searchParams?.status || "all";
  const initialSearch = searchParams?.search || "";

  // Load products for current filter
  const products = await listSourceProducts(db, {
    workspaceId: workspace.id,
    shopProfileId: activeShop.id,
    status: currentStatus,
    search: initialSearch,
  });

  // Calculate pipeline counts across active statuses
  const { data: allActiveRows } = await db
    .from("source_products")
    .select("status")
    .eq("workspace_id", workspace.id)
    .eq("shop_profile_id", activeShop.id)
    .is("trashed_at", null);

  const { count: trashedCount } = await db
    .from("source_products")
    .select("*", { count: "exact", head: true })
    .eq("workspace_id", workspace.id)
    .eq("shop_profile_id", activeShop.id)
    .not("trashed_at", "is", null);

  const pipelineCounts: Record<string, number> = {
    draft: 0,
    approved: 0,
    published: 0,
    archived: 0,
    rejected: 0,
    trashed: trashedCount || 0,
  };

  (allActiveRows || []).forEach((r) => {
    if (r.status in pipelineCounts) {
      pipelineCounts[r.status]++;
    }
  });

  return (
    <CatalogClientView
      workspaceId={workspace.id}
      shopProfileId={activeShop.id}
      nextItemNumber={activeShop.next_item_number}
      products={products}
      pipelineCounts={pipelineCounts}
      currentStatus={currentStatus}
      initialSearch={initialSearch}
      billingEnabled={isBillingEnabled()}
    />
  );
}
