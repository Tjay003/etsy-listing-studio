import { notFound } from "next/navigation";
import type { AppSession } from "@/lib/app-session";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import {
  estimateCloudScenePromptCallCredits,
  estimateCloudTextCallCredits,
  getCreditsPerUsd,
} from "@/lib/ai-usage-pricing";
import { pickStudioInitialJob } from "@/lib/job-retry";
import { getListingDrafts } from "@/services/copywriting-service";
import { listSceneVariants } from "@/services/scene-generation-service";
import { loadStudioRailProducts } from "@/services/product-status-service";
import {
  loadSiblingDifferentiationContext,
  type SiblingDifferentiationContext,
} from "@/services/sibling-context-service";
import { StudioView, type StudioRailProduct } from "../[productId]/studio-view";
import type { JobRecord } from "@/services/copywriting-service";
import { totalAvailableCredits } from "@/services/credit-wallet-service";

function resolveRailThumbnailUrl(img?: {
  storage_kind?: string;
  remote_url?: string | null;
  r2_key?: string | null;
} | null): string {
  if (!img) return "/placeholder.svg";
  if (img.storage_kind === "r2" && img.r2_key) {
    return `/api/storage/${img.r2_key}`;
  }
  return img.remote_url || (img.r2_key ? `/api/storage/${img.r2_key}` : null) || "/placeholder.svg";
}

/** Loads all Studio product, draft, variant, and rail data in a single parallel wave. */
export async function loadStudioProductView({
  db,
  workspace,
  shopProfiles,
  activeShop,
  wallet,
  productId,
}: {
  db: AppSession["db"];
  workspace: AppSession["workspace"];
  shopProfiles?: AppSession["shopProfiles"];
  activeShop: AppSession["activeShop"];
  wallet?: AppSession["wallet"];
  productId: string;
}) {
  const [
    { data: product, error: prodErr },
    { data: images },
    drafts,
    variants,
    { data: runningJob },
    { data: latestCopyJob },
    railSourceProducts,
    { data: railJobs },
  ] = await Promise.all([
    db
      .from("source_products")
      .select("*")
      .eq("workspace_id", workspace.id)
      .eq("id", productId)
      .maybeSingle(),
    db
      .from("product_images")
      .select("*")
      .eq("workspace_id", workspace.id)
      .eq("product_id", productId)
      .order("sort_index", { ascending: true }),
    getListingDrafts(db, workspace.id, productId),
    listSceneVariants(db, workspace.id, productId),
    db
      .from("jobs")
      .select("*")
      .eq("workspace_id", workspace.id)
      .eq("product_id", productId)
      .in("status", ["queued", "processing"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from("jobs")
      .select("*")
      .eq("workspace_id", workspace.id)
      .eq("product_id", productId)
      .in("kind", ["copywriting.create", "copywriting.tweak"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Per product, so the rail stays right past PostgREST's 1,000-row cap.
    loadStudioRailProducts(db, workspace.id, activeShop.id),
    db
      .from("jobs")
      .select("product_id, status, progress_percent")
      .eq("workspace_id", workspace.id)
      .in("status", ["queued", "processing"])
      .order("created_at", { ascending: false }),
  ]);

  if (prodErr || !product) {
    notFound();
  }

  let siblingContext: SiblingDifferentiationContext = { drafts: [], scenes: [] };
  try {
    siblingContext = await loadSiblingDifferentiationContext(db, {
      workspaceId: workspace.id,
      product,
    });
  } catch (err) {
    console.warn(`[studio] failed to load sibling context for product ${productId}:`, err);
  }

  const activeJob = pickStudioInitialJob(
    runningJob as unknown as Parameters<typeof pickStudioInitialJob>[0],
    latestCopyJob as unknown as Parameters<typeof pickStudioInitialJob>[1],
    drafts
  );

  const railProductIdSet = new Set(railSourceProducts.map((p) => p.id));

  let railProducts: StudioRailProduct[] = [];
  if (railProductIdSet.size > 0) {
    const activeJobByProduct = new Map<
      string,
      { status: string; progress_percent: number | null }
    >();
    for (const job of railJobs || []) {
      if (!job.product_id || !railProductIdSet.has(job.product_id)) continue;
      if (!activeJobByProduct.has(job.product_id)) {
        activeJobByProduct.set(job.product_id, {
          status: job.status,
          progress_percent: job.progress_percent ?? null,
        });
      }
    }

    railProducts = railSourceProducts.map((p) => {
      return {
        id: p.id,
        item_number: p.item_number,
        title: p.title,
        status: p.status,
        reference_image_id: p.reference_image_id,
        thumbnailUrl: resolveRailThumbnailUrl(p.thumbnailImage),
        latestDraft: p.latestDraft,
        activeJob: activeJobByProduct.get(p.id) ?? null,
      };
    });
  }

  let prevProductId: string | null = null;
  let nextProductId: string | null = null;
  if (railSourceProducts.length > 0) {
    const currentIndex = railSourceProducts.findIndex((p) => p.id === product.id);
    if (currentIndex > 0) prevProductId = railSourceProducts[currentIndex - 1].id;
    if (currentIndex >= 0 && currentIndex < railSourceProducts.length - 1) {
      nextProductId = railSourceProducts[currentIndex + 1].id;
    }
  }

  return (
    <StudioView
      workspaceId={workspace.id}
      copywritingMode={(workspace.copywriting_mode as any) || "cli_queue"}
      billingEnabled={isBillingEnabled()}
      aiCapabilities={getAiCapabilities()}
      creditsPerUsd={getCreditsPerUsd()}
      product={product}
      images={images || []}
      drafts={drafts}
      variants={variants}
      activeJob={activeJob as unknown as JobRecord | null}
      shopProfile={activeShop}
      shopProfiles={(shopProfiles ?? [activeShop]).map((s) => ({
        id: s.id,
        shop_name: s.shop_name,
      }))}
      creditBalance={wallet ? totalAvailableCredits(wallet) : 0}
      copyCreditsPerProduct={estimateCloudTextCallCredits()}
      scenePromptCreditsPerProduct={estimateCloudScenePromptCallCredits()}
      prevProductId={prevProductId}
      nextProductId={nextProductId}
      railProducts={railProducts}
      siblingDrafts={siblingContext.drafts}
    />
  );
}
