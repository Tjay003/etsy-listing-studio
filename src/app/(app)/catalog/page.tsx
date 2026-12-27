import { Suspense } from "react";
import { requireAppSession } from "@/lib/app-session";
import { RouteLoadingSkeleton } from "../_components/route-loading-skeleton";
import {
  estimateCloudBatchCreditsPerProduct,
  estimateCloudPromptsBatchCreditsPerProduct,
  estimateCloudScenePromptCallCredits,
  estimateCloudTextCallCredits,
} from "@/lib/ai-usage-pricing";
import { resolveEffectiveSceneSlots, type SceneSlotConfig } from "@/lib/scene-blueprint";
import { normalizePricingRounding } from "@/lib/domain/pricing";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import type { JobRecord } from "@/services/copywriting-service";
import { totalAvailableCredits } from "@/services/credit-wallet-service";
import { listSourceProducts } from "@/services/ingest-service";
import { loadCatalogSiblingShops } from "@/services/product-lineage-service";
import { loadCatalogProductStatus } from "@/services/product-status-service";
import {
  CatalogClientView,
  type ProductCopyStatus,
  type ProductSceneStatus,
} from "./catalog-client";

export const dynamic = "force-dynamic";

export default function CatalogPage(props: {
  searchParams?: Promise<{ search?: string; status?: string }>;
}) {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/catalog" />}>
      <CatalogContent searchParams={props.searchParams} />
    </Suspense>
  );
}

async function CatalogContent(props: {
  searchParams?: Promise<{ search?: string; status?: string }>;
}) {
  const searchParams = await props.searchParams;
  const { db, workspace, shopProfiles, activeShop, wallet } = await requireAppSession();

  const currentStatus = searchParams?.status || "all";
  const initialSearch = searchParams?.search || "";

  // Products (summary columns) and each product's draft, job and scene status in one parallel wave
  const [products, statusByProduct] = await Promise.all([
    listSourceProducts(db, {
      workspaceId: workspace.id,
      shopProfileId: activeShop.id,
      includeAllStatuses: true,
      summaryOnly: true,
    }),
    loadCatalogProductStatus(db, workspace.id, activeShop.id),
  ]);

  let siblingShopsByProduct: Record<string, string[]> = {};
  try {
    siblingShopsByProduct = await loadCatalogSiblingShops(db, {
      workspaceId: workspace.id,
      activeShopProfileId: activeShop.id,
      products,
      shopProfiles,
    });
  } catch (err) {
    console.warn("[catalog] failed to load sibling shops:", err);
  }

  const pipelineCounts: Record<string, number> = {
    draft: 0,
    approved: 0,
    published: 0,
    archived: 0,
    rejected: 0,
    trashed: 0,
  };

  const productIdSet = new Set<string>();
  for (const p of products) {
    productIdSet.add(p.id);
    if (p.trashed_at) {
      pipelineCounts.trashed++;
    } else if (p.status in pipelineCounts) {
      pipelineCounts[p.status]++;
    }
  }

  const copyStatusMap: Record<string, ProductCopyStatus> = {};
  const sceneStatusMap: Record<string, ProductSceneStatus> = {};
  const initialJobs: JobRecord[] = [];

  for (const pid of productIdSet) {
    const status = statusByProduct.get(pid);
    const latestCopy = status?.latestCopyJob ?? null;
    const latestI2I = status?.latestPromptsJob ?? null;
    copyStatusMap[pid] = {
      latestDraft: status?.latestDraft ?? null,
      hasApprovedDraft: status?.hasApprovedDraft ?? false,
      latestJob: latestCopy,
    };
    sceneStatusMap[pid] = {
      hasPromptPack: status?.hasPromptPack ?? false,
      sceneCount: status?.sceneCount ?? 0,
    };
    if (latestCopy) initialJobs.push(latestCopy);
    if (latestI2I) initialJobs.push(latestI2I);
  }

  const aiCapabilities = getAiCapabilities();
  // Server-side: the estimate reads model and pricing env vars the browser does not have.
  const sceneCount = aiCapabilities.scenesEnabled
    ? resolveEffectiveSceneSlots(activeShop.scene_slots as SceneSlotConfig[] | null).length
    : 0;
  const cloudCreditsPerProduct = estimateCloudBatchCreditsPerProduct(sceneCount);
  const cloudPromptsCreditsPerProduct =
    estimateCloudPromptsBatchCreditsPerProduct();
  const cloudCopyCreditsPerProduct = estimateCloudTextCallCredits();
  const cloudScenePromptCreditsPerProduct =
    estimateCloudScenePromptCallCredits();

  return (
    <CatalogClientView
      workspaceId={workspace.id}
      shopProfileId={activeShop.id}
      shopProfiles={shopProfiles.map((s) => ({
        id: s.id,
        shop_name: s.shop_name,
      }))}
      activeShopPricing={{
        markupMultiplier: activeShop.pricing_markup_multiplier ?? null,
        rounding: normalizePricingRounding(activeShop.pricing_rounding),
      }}
      nextItemNumber={activeShop.next_item_number}
      products={products}
      pipelineCounts={pipelineCounts}
      currentStatus={currentStatus}
      initialSearch={initialSearch}
      billingEnabled={isBillingEnabled()}
      scenesEnabled={aiCapabilities.scenesEnabled}
      cloudCopyEnabled={aiCapabilities.copywritingApiEnabled}
      creditBalance={totalAvailableCredits(wallet)}
      cloudCreditsPerProduct={cloudCreditsPerProduct}
      cloudPromptsCreditsPerProduct={cloudPromptsCreditsPerProduct}
      cloudCopyCreditsPerProduct={cloudCopyCreditsPerProduct}
      cloudScenePromptCreditsPerProduct={cloudScenePromptCreditsPerProduct}
      copywritingMode={
        (workspace.copywriting_mode as "cli_queue" | "direct_api") || "cli_queue"
      }
      initialJobs={initialJobs}
      copyStatusMap={copyStatusMap}
      sceneStatusMap={sceneStatusMap}
      siblingShopsByProduct={siblingShopsByProduct}
    />
  );
}
