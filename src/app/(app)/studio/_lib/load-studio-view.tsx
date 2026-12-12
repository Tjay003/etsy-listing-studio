import { notFound } from "next/navigation";
import type { AppSession } from "@/lib/app-session";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import { getCreditsPerUsd } from "@/lib/ai-usage-pricing";
import { pickStudioInitialJob } from "@/lib/job-retry";
import { getListingDrafts } from "@/services/copywriting-service";
import { listSceneVariants } from "@/services/scene-generation-service";
import { StudioView, type StudioRailProduct } from "../[productId]/studio-view";
import type { JobRecord } from "@/services/copywriting-service";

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
  activeShop,
  productId,
}: {
  db: AppSession["db"];
  workspace: AppSession["workspace"];
  activeShop: AppSession["activeShop"];
  productId: string;
}) {
  const [
    { data: product, error: prodErr },
    { data: images },
    drafts,
    variants,
    { data: runningJob },
    { data: latestCopyJob },
    { data: shopProducts },
    { data: railImages },
    { data: railDrafts },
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
    db
      .from("source_products")
      .select("id, item_number, title, status, reference_image_id")
      .eq("workspace_id", workspace.id)
      .eq("shop_profile_id", activeShop.id)
      .is("trashed_at", null)
      .order("item_number", { ascending: true }),
    db
      .from("product_images")
      .select("id, product_id, sort_index, storage_kind, remote_url, r2_key")
      .eq("workspace_id", workspace.id)
      .order("sort_index", { ascending: true }),
    db
      .from("listing_drafts")
      .select("product_id, version, review_status")
      .eq("workspace_id", workspace.id)
      .order("version", { ascending: false }),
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

  const activeJob = pickStudioInitialJob(
    runningJob as unknown as Parameters<typeof pickStudioInitialJob>[0],
    latestCopyJob as unknown as Parameters<typeof pickStudioInitialJob>[1],
    drafts
  );

  const railSourceProducts = shopProducts || [];
  const railProductIdSet = new Set(railSourceProducts.map((p) => p.id));

  let railProducts: StudioRailProduct[] = [];
  if (railProductIdSet.size > 0) {
    const firstImageByProduct = new Map<string, any>();
    const imageById = new Map<string, any>();
    for (const img of railImages || []) {
      if (!railProductIdSet.has(img.product_id)) continue;
      imageById.set(img.id, img);
      if (!firstImageByProduct.has(img.product_id)) {
        firstImageByProduct.set(img.product_id, img);
      }
    }

    const latestDraftByProduct = new Map<
      string,
      { version: number; review_status: string }
    >();
    for (const draft of railDrafts || []) {
      if (!railProductIdSet.has(draft.product_id)) continue;
      if (!latestDraftByProduct.has(draft.product_id)) {
        latestDraftByProduct.set(draft.product_id, {
          version: draft.version,
          review_status: draft.review_status,
        });
      }
    }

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
      const thumbImg =
        (p.reference_image_id ? imageById.get(p.reference_image_id) : null) ||
        firstImageByProduct.get(p.id) ||
        null;

      return {
        id: p.id,
        item_number: p.item_number,
        title: p.title,
        status: p.status,
        reference_image_id: p.reference_image_id,
        thumbnailUrl: resolveRailThumbnailUrl(thumbImg),
        latestDraft: latestDraftByProduct.get(p.id) ?? null,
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
      prevProductId={prevProductId}
      nextProductId={nextProductId}
      railProducts={railProducts}
    />
  );
}
