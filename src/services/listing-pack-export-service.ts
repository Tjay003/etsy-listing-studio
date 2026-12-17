import { formatItemNumber } from "@/lib/domain/item-numbering";
import { galleryFileName, orderGalleryPhotos, sceneLabel } from "@/lib/domain/photo-order";
import { resolveAltText } from "@/lib/domain/alt-text";
import { resolveExportPrice, type PricingRounding } from "@/lib/domain/pricing";
import type { ListingExportRow } from "@/lib/export/listing-export";

export interface ListingExportProduct {
  id: string;
  item_number: number | null | undefined;
  source_key?: string | null;
  source_url?: string | null;
  title: string;
  supplier_price?: string | null;
  quotation_price?: string | null;
  description_text?: string | null;
  status?: string | null;
  edited_photos_ready?: boolean | null;
}

export interface ListingExportShop {
  id: string;
  shop_name: string;
  google_sheets_webhook_url?: string | null;
}

export interface ListingExportDraft {
  id?: string;
  version?: number;
  title?: string | null;
  category?: string | null;
  description?: string | null;
  tags?: string[] | null;
  review_status?: string | null;
  evidence?: unknown[] | null;
}

export interface ListingExportVariant {
  id: string;
  product_id?: string;
  workspace_id?: string;
  approved?: boolean | null;
  preset_key?: string | null;
  format?: string | null;
  r2_key?: string | null;
  public_url?: string | null;
  scrub_audit?: unknown | null;
  position?: number | null;
  alt_text?: string | null;
  created_at?: string | null;
}


export interface ProductExportBundle {
  draft: ListingExportDraft | null;
  sceneVariants: ListingExportVariant[];
}

/**
 * Consolidates the query logic for fetching the best listing draft (preferring approved)
 * and all scene variants for a single product.
 */
export async function fetchProductExportBundle(
  client: any,
  workspaceId: string,
  productId: string
): Promise<ProductExportBundle> {
  const map = await fetchBatchProductExportBundles(client, workspaceId, [productId]);
  return map.get(productId) || { draft: null, sceneVariants: [] };
}

/**
 * Consolidates the batch query logic for fetching drafts and scene variants across multiple products,
 * executing parallel queries with `in("product_id", productIds)` to avoid N+1 query bottlenecks.
 */
export async function fetchBatchProductExportBundles(
  client: any,
  workspaceId: string,
  productIds: string[]
): Promise<Map<string, ProductExportBundle>> {
  const map = new Map<string, ProductExportBundle>();
  if (productIds.length === 0) return map;

  const [{ data: drafts }, { data: scenes }] = await Promise.all([
    client
      .from("listing_drafts")
      .select("*")
      .eq("workspace_id", workspaceId)
      .in("product_id", productIds)
      .order("version", { ascending: false }),
    client
      .from("scene_variants")
      .select("*")
      .eq("workspace_id", workspaceId)
      .in("product_id", productIds),
  ]);

  for (const pid of productIds) {
    const productDrafts = (drafts || []).filter((d: any) => d.product_id === pid);
    const productScenes = (scenes || []).filter((s: any) => s.product_id === pid);

    const latestApproved = productDrafts.find((d: any) => d.review_status === "approved");
    const selectedDraft = latestApproved || productDrafts[0] || null;

    map.set(pid, {
      draft: selectedDraft,
      sceneVariants: productScenes,
    });
  }

  return map;
}

/** `<NNN>-<slug>`: the item number and source-key slug the listing packs use. */
export function listingFolderName(product: Pick<ListingExportProduct, "item_number" | "source_key">): string {
  const num = formatItemNumber(product.item_number ?? 0).replace("#", "");
  const slug = (product.source_key || "item").replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
  return `${num}-${slug}`;
}

function photoExtension(format: string | null | undefined): string {
  if (format === "png") return "png";
  if (format === "webp") return "webp";
  return "jpg";
}

export interface ListingGalleryPhoto {
  variantId: string;
  /** 1-based Gallery Order position among the approved photos. */
  position: number;
  fileName: string;
  r2Key: string;
  altText: string;
}

/**
 * The approved photos in Gallery Order with their file names and resolved Alt
 * Text. The Listing Export ZIP and the Google Sheets / Drive sync both use it,
 * so a photo has the same name and text in both places.
 */
export function listingGalleryPhotos(
  sceneVariants: readonly ListingExportVariant[],
  listingTitle: string
): ListingGalleryPhoto[] {
  return orderGalleryPhotos(sceneVariants)
    .filter((v) => Boolean(v.r2_key))
    .map((v, i) => {
      const position = i + 1;
      return {
        variantId: v.id,
        position,
        fileName: galleryFileName(position, sceneLabel(v.preset_key, position), photoExtension(v.format)),
        r2Key: String(v.r2_key).replace(/^\/+/, ""),
        altText: resolveAltText(v.alt_text, { listingTitle, presetKey: v.preset_key, position }),
      };
    });
}

/**
 * JSON for the browser-built Listing Export: one row per product the caller
 * may see, in item-number order. Products and scenes are filtered by
 * `workspace_id` and `trashed_at is null`; unknown or foreign ids are left
 * out. Copy follows the export rule (approved draft, else the latest).
 * Photos are the approved Scene Variants in Gallery Order, each with its
 * same-origin `/api/storage/<key>` path and resolved Alt Text.
 */
export async function buildListingExportData(
  client: any,
  workspaceId: string,
  productIds: string[]
): Promise<ListingExportRow[]> {
  if (productIds.length === 0) return [];

  const { data: products, error } = await client
    .from("source_products")
    .select(
      `id, item_number, source_key, title, description_text, quotation_price, custom_listing_price,
       shop_profile:shop_profiles!source_products_shop_profile_id_fkey(shop_name, pricing_markup_multiplier, pricing_rounding)`
    )
    .eq("workspace_id", workspaceId)
    .is("trashed_at", null)
    .in("id", productIds)
    .order("item_number", { ascending: true });
  if (error) throw error;
  if (!products || products.length === 0) return [];

  const bundles = await fetchBatchProductExportBundles(
    client,
    workspaceId,
    products.map((p: { id: string }) => p.id)
  );

  return products.map((product: any): ListingExportRow => {
    const { draft, sceneVariants } = bundles.get(product.id) || { draft: null, sceneVariants: [] };
    const title = draft?.title || product.title || "";
    const photos = listingGalleryPhotos(sceneVariants, title).map(({ r2Key, ...photo }) => ({
      ...photo,
      storagePath: `/api/storage/${r2Key}`,
    }));

    return {
      productId: product.id,
      itemNumber: product.item_number ?? 0,
      folderName: listingFolderName(product),
      title,
      description: draft?.description || product.description_text || "",
      tags: Array.isArray(draft?.tags) ? draft.tags : [],
      price: resolveExportPrice({
        quotationPrice: product.quotation_price,
        customListingPrice: product.custom_listing_price,
        markupMultiplier: product.shop_profile?.pricing_markup_multiplier ?? null,
        rounding: (product.shop_profile?.pricing_rounding as PricingRounding | undefined) ?? "none",
      }),
      category: draft?.category || "",
      copyApproved: draft?.review_status === "approved",
      shopName: product.shop_profile?.shop_name || "",
      photos,
    };
  });
}
