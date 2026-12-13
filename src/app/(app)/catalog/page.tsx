import { requireAppSession } from "@/lib/app-session";
import {
  estimateCloudBatchCreditsPerProduct,
  estimateCloudPromptsBatchCreditsPerProduct,
} from "@/lib/ai-usage-pricing";
import { resolveEffectiveSceneSlots, type SceneSlotConfig } from "@/lib/scene-blueprint";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import type { JobRecord } from "@/services/copywriting-service";
import { listSourceProducts } from "@/services/ingest-service";
import {
  CatalogClientView,
  type ProductCopyStatus,
  type ProductSceneStatus,
} from "./catalog-client";

export const dynamic = "force-dynamic";

export default async function CatalogPage({
  searchParams,
}: {
  searchParams?: { search?: string; status?: string };
}) {
  const { db, workspace, activeShop } = await requireAppSession();

  const currentStatus = searchParams?.status || "all";
  const initialSearch = searchParams?.search || "";

  // Load all shop products (summary columns) + latest drafts + copy jobs + scene status in one parallel wave
  const [products, { data: drafts }, { data: jobs }, { data: promptPacks }, { data: sceneVariants }] =
    await Promise.all([
      listSourceProducts(db, {
        workspaceId: workspace.id,
        shopProfileId: activeShop.id,
        includeAllStatuses: true,
        summaryOnly: true,
      }),
      db
        .from("listing_drafts")
        .select("product_id, version, review_status")
        .eq("workspace_id", workspace.id)
        .order("version", { ascending: false }),
      db
        .from("jobs")
        .select(
          "id, workspace_id, product_id, kind, status, executor, attempts, instruction, target_fields, parent_draft_id, progress_stage, progress_percent, progress_message, error, started_at, finished_at, created_at, updated_at"
        )
        .eq("workspace_id", workspace.id)
        .in("kind", ["copywriting.create", "copywriting.tweak", "scene.prompts"])
        .order("created_at", { ascending: false }),
      db
        .from("scene_prompt_packs")
        .select("product_id")
        .eq("workspace_id", workspace.id),
      db
        .from("scene_variants")
        .select("product_id")
        .eq("workspace_id", workspace.id),
    ]);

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

  if (productIdSet.size > 0) {
    const promptPackProductIds = new Set<string>();
    for (const pack of promptPacks || []) {
      if (productIdSet.has(pack.product_id)) {
        promptPackProductIds.add(pack.product_id);
      }
    }
    const sceneCountByProduct = new Map<string, number>();
    for (const variant of sceneVariants || []) {
      if (productIdSet.has(variant.product_id)) {
        sceneCountByProduct.set(
          variant.product_id,
          (sceneCountByProduct.get(variant.product_id) ?? 0) + 1
        );
      }
    }

    const latestDraftByProduct = new Map<
      string,
      { version: number; review_status: string }
    >();
    for (const draft of drafts || []) {
      if (productIdSet.has(draft.product_id) && !latestDraftByProduct.has(draft.product_id)) {
        latestDraftByProduct.set(draft.product_id, {
          version: draft.version,
          review_status: draft.review_status,
        });
      }
    }

    const latestCopyJobByProduct = new Map<string, JobRecord>();
    const latestI2IJobByProduct = new Map<string, JobRecord>();
    for (const job of jobs || []) {
      if (!job.product_id || !productIdSet.has(job.product_id)) continue;
      if (job.kind === "scene.prompts") {
        if (!latestI2IJobByProduct.has(job.product_id)) {
          latestI2IJobByProduct.set(job.product_id, job as unknown as JobRecord);
        }
      } else if (
        job.kind === "copywriting.create" ||
        job.kind === "copywriting.tweak"
      ) {
        if (!latestCopyJobByProduct.has(job.product_id)) {
          latestCopyJobByProduct.set(job.product_id, job as unknown as JobRecord);
        }
      }
    }

    for (const pid of productIdSet) {
      const latestCopy = latestCopyJobByProduct.get(pid) ?? null;
      const latestI2I = latestI2IJobByProduct.get(pid) ?? null;
      copyStatusMap[pid] = {
        latestDraft: latestDraftByProduct.get(pid) ?? null,
        latestJob: latestCopy,
      };
      sceneStatusMap[pid] = {
        hasPromptPack: promptPackProductIds.has(pid),
        sceneCount: sceneCountByProduct.get(pid) ?? 0,
      };
      if (latestCopy) initialJobs.push(latestCopy);
      if (latestI2I) initialJobs.push(latestI2I);
    }
  }

  const aiCapabilities = getAiCapabilities();
  // Server-side: the estimate reads model and pricing env vars the browser does not have.
  const sceneCount = aiCapabilities.scenesEnabled
    ? resolveEffectiveSceneSlots(activeShop.scene_slots as SceneSlotConfig[] | null).length
    : 0;
  const cloudCreditsPerProduct = estimateCloudBatchCreditsPerProduct(sceneCount);
  const cloudPromptsCreditsPerProduct =
    estimateCloudPromptsBatchCreditsPerProduct();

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
      cloudCopyEnabled={aiCapabilities.copywritingApiEnabled}
      cloudCreditsPerProduct={cloudCreditsPerProduct}
      cloudPromptsCreditsPerProduct={cloudPromptsCreditsPerProduct}
      copywritingMode={
        (workspace.copywriting_mode as "cli_queue" | "direct_api") || "cli_queue"
      }
      initialJobs={initialJobs}
      copyStatusMap={copyStatusMap}
      sceneStatusMap={sceneStatusMap}
    />
  );
}
