import type { Db } from "./errors";
import type { JobRecord } from "./copywriting-service";
// Circular with google-sheets-sync-service, but only functions are used at
// call time, so module load order does not matter.
import { isSheetEligible } from "./google-sheets-sync-service";

/**
 * Per-product status for Catalog, the Studio rail and Sheets.
 *
 * PostgREST caps every response at max_rows (1000, supabase/config.toml).
 * Loading drafts, jobs or scenes workspace-wide and grouping them in
 * JavaScript silently loses products once a table passes 1,000 rows: a
 * product with only old drafts then shows as unbuilt, and batch actions pay
 * to write its copy again. These loaders read each product's rows as an
 * embedded resource of that product instead. The cap then applies only to
 * the products list itself, and each embed is limited per product.
 */

const JOB_COLUMNS =
  "id, workspace_id, product_id, kind, status, executor, attempts, instruction, target_fields, parent_draft_id, progress_stage, progress_percent, progress_message, error, started_at, finished_at, created_at, updated_at";

const COPY_JOB_KINDS = ["copywriting.create", "copywriting.tweak"];

export interface DraftSummary {
  version: number;
  review_status: string;
}

export interface CatalogProductStatus {
  latestDraft: DraftSummary | null;
  hasApprovedDraft: boolean;
  latestCopyJob: JobRecord | null;
  latestPromptsJob: JobRecord | null;
  hasPromptPack: boolean;
  sceneCount: number;
}

function countOf(rows: unknown): number {
  return (Array.isArray(rows) && (rows[0] as { count?: number } | undefined)?.count) || 0;
}

function firstOf<T>(rows: unknown): T | null {
  return Array.isArray(rows) && rows.length > 0 ? (rows[0] as T) : null;
}

/** Latest draft, latest copy and prompts jobs, and scene counts for every product in a shop. */
export async function loadCatalogProductStatus(
  db: Db,
  workspaceId: string,
  shopProfileId: string
): Promise<Map<string, CatalogProductStatus>> {
  const { data, error } = await db
    .from("source_products")
    .select(
      `id,
      latest_draft:listing_drafts(version, review_status),
      approved_draft:listing_drafts(id),
      copy_job:jobs(${JOB_COLUMNS}),
      prompts_job:jobs(${JOB_COLUMNS}),
      scene_prompt_packs(count),
      scene_variants(count)`
    )
    .eq("workspace_id", workspaceId)
    .eq("shop_profile_id", shopProfileId)
    .order("version", { referencedTable: "latest_draft", ascending: false })
    .limit(1, { referencedTable: "latest_draft" })
    .eq("approved_draft.review_status", "approved")
    .limit(1, { referencedTable: "approved_draft" })
    .in("copy_job.kind", COPY_JOB_KINDS)
    .order("created_at", { referencedTable: "copy_job", ascending: false })
    .limit(1, { referencedTable: "copy_job" })
    .eq("prompts_job.kind", "scene.prompts")
    .order("created_at", { referencedTable: "prompts_job", ascending: false })
    .limit(1, { referencedTable: "prompts_job" });
  if (error) throw new Error(`Failed to load product status: ${error.message}`);

  const byProduct = new Map<string, CatalogProductStatus>();
  for (const row of data ?? []) {
    const latestDraft = firstOf<DraftSummary>(row.latest_draft);
    const approvedDraft = firstOf<{ id: string }>(row.approved_draft);
    byProduct.set(row.id, {
      latestDraft,
      hasApprovedDraft:
        Boolean(approvedDraft) || latestDraft?.review_status === "approved",
      latestCopyJob: firstOf<JobRecord>(row.copy_job),
      latestPromptsJob: firstOf<JobRecord>(row.prompts_job),
      hasPromptPack: countOf(row.scene_prompt_packs) > 0,
      sceneCount: countOf(row.scene_variants),
    });
  }
  return byProduct;
}

export interface RailImage {
  id: string;
  product_id: string;
  sort_index: number;
  storage_kind: string;
  remote_url: string | null;
  r2_key: string | null;
}

export interface StudioRailSource {
  id: string;
  item_number: number;
  title: string;
  status: string;
  reference_image_id: string | null;
  latestDraft: DraftSummary | null;
  /** The reference image when set, else the first image by sort order. */
  thumbnailImage: RailImage | null;
}

/** The shop's live products for the Studio rail, each with its latest draft and thumbnail. */
export async function loadStudioRailProducts(
  db: Db,
  workspaceId: string,
  shopProfileId: string
): Promise<StudioRailSource[]> {
  const { data, error } = await db
    .from("source_products")
    .select(
      `id, item_number, title, status, reference_image_id,
      latest_draft:listing_drafts(version, review_status),
      product_images(id, product_id, sort_index, storage_kind, remote_url, r2_key)`
    )
    .eq("workspace_id", workspaceId)
    .eq("shop_profile_id", shopProfileId)
    .is("trashed_at", null)
    .order("item_number", { ascending: true })
    .order("version", { referencedTable: "latest_draft", ascending: false })
    .limit(1, { referencedTable: "latest_draft" })
    .order("sort_index", { referencedTable: "product_images", ascending: true });
  if (error) throw new Error(`Failed to load Studio rail: ${error.message}`);

  return (data ?? []).map((row) => {
    const images = (row.product_images ?? []) as RailImage[];
    const thumbnailImage =
      (row.reference_image_id && images.find((img) => img.id === row.reference_image_id)) ||
      images[0] ||
      null;
    return {
      id: row.id,
      item_number: row.item_number,
      title: row.title,
      status: row.status,
      reference_image_id: row.reference_image_id,
      latestDraft: firstOf<DraftSummary>(row.latest_draft),
      thumbnailImage,
    };
  });
}

/**
 * Live products for the Sheets page, each with its latest approved draft (the
 * only one a sync may send), its latest draft (display only), whether it may
 * go to the sheet, and all of its scenes. One query, whatever the product
 * count; batch Sheets sync narrows it with `filter`.
 */
export async function loadSheetsProducts(
  db: Db,
  workspaceId: string,
  filter: { shopProfileId?: string; productIds?: string[] } = {}
) {
  let query = db
    .from("source_products")
    .select(
      `*,
      shop_profile:shop_profiles!source_products_shop_profile_id_fkey(*),
      approved_draft:listing_drafts(*),
      latest_draft:listing_drafts(*),
      scene_variants(*)`
    )
    .eq("workspace_id", workspaceId)
    .is("trashed_at", null)
    .order("item_number", { ascending: true })
    .eq("approved_draft.review_status", "approved")
    .order("version", { referencedTable: "approved_draft", ascending: false })
    .limit(1, { referencedTable: "approved_draft" })
    .order("version", { referencedTable: "latest_draft", ascending: false })
    .limit(1, { referencedTable: "latest_draft" });
  if (filter.shopProfileId) query = query.eq("shop_profile_id", filter.shopProfileId);
  if (filter.productIds && filter.productIds.length > 0) query = query.in("id", filter.productIds);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to load Sheets products: ${error.message}`);

  return (data ?? []).map(({ approved_draft, latest_draft, scene_variants, ...product }) => {
    const scenes = scene_variants ?? [];
    const approvedDraft = firstOf<(typeof latest_draft)[number]>(approved_draft);
    return {
      ...product,
      approvedDraft,
      latestDraft: firstOf<(typeof latest_draft)[number]>(latest_draft),
      sheetEligible: isSheetEligible({ approvedDraft }),
      scenes,
      approvedScenesCount: scenes.filter((s) => Boolean(s.approved)).length,
    };
  });
}
