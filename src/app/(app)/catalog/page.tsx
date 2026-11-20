import { requireAppSession } from "@/lib/app-session";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import type { JobRecord } from "@/services/copywriting-service";
import { listSourceProducts } from "@/services/ingest-service";
import { CatalogClientView, type ProductCopyStatus } from "./catalog-client";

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

  const productIds = products.map((p) => p.id);
  const copyStatusMap: Record<string, ProductCopyStatus> = {};

  if (productIds.length > 0) {
    const [{ data: drafts }, { data: jobs }] = await Promise.all([
      db
        .from("listing_drafts")
        .select("product_id, version, review_status")
        .eq("workspace_id", workspace.id)
        .in("product_id", productIds)
        .order("version", { ascending: false }),
      db
        .from("jobs")
        .select(
          "id, workspace_id, product_id, kind, status, instruction, target_fields, parent_draft_id, progress_stage, progress_percent, progress_message, error, started_at, finished_at, created_at, updated_at"
        )
        .eq("workspace_id", workspace.id)
        .in("product_id", productIds)
        .in("kind", ["copywriting.create", "copywriting.tweak"])
        .order("created_at", { ascending: false }),
    ]);

    const latestDraftByProduct = new Map<
      string,
      { version: number; review_status: string }
    >();
    for (const draft of drafts || []) {
      if (!latestDraftByProduct.has(draft.product_id)) {
        latestDraftByProduct.set(draft.product_id, {
          version: draft.version,
          review_status: draft.review_status,
        });
      }
    }

    const latestJobByProduct = new Map<string, JobRecord>();
    for (const job of jobs || []) {
      if (!latestJobByProduct.has(job.product_id)) {
        latestJobByProduct.set(job.product_id, job as JobRecord);
      }
    }

    for (const pid of productIds) {
      copyStatusMap[pid] = {
        latestDraft: latestDraftByProduct.get(pid) ?? null,
        latestJob: latestJobByProduct.get(pid) ?? null,
      };
    }
  }

  const aiCapabilities = getAiCapabilities();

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
      scenesEnabled={aiCapabilities.scenesEnabled}
      copywritingMode={
        (workspace.copywriting_mode as "cli_queue" | "direct_api") || "cli_queue"
      }
      copyStatusMap={copyStatusMap}
    />
  );
}
