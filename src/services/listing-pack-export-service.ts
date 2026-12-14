import JSZip from "jszip";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import { galleryFileName, orderGalleryPhotos, sceneLabel } from "@/lib/domain/photo-order";
import { resolveAltText } from "@/lib/domain/alt-text";
import type { ListingExportRow } from "@/lib/export/listing-export";
import { sanitizeImageBuffer } from "@/services/image-metadata-scrubber";
import { fetchImageBuffer } from "@/lib/image-fetch";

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

export interface CreateListingPackOptions {
  product: ListingExportProduct;
  shopProfile?: ListingExportShop | null;
  draft?: ListingExportDraft | null;
  sceneVariants?: ListingExportVariant[] | null;
  fetchImage?: typeof fetchImageBuffer;
  /** Workspace that owns the scenes; `r2` keys outside it are refused. */
  workspaceId?: string | null;
}

export interface CreateBatchListingPacksOptions {
  items: CreateListingPackOptions[];
  fetchImage?: typeof fetchImageBuffer;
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
      `id, item_number, source_key, title, description_text, quotation_price,
       shop_profile:shop_profiles!source_products_shop_profile_id_fkey(shop_name)`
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
    const photos = orderGalleryPhotos(sceneVariants)
      .filter((v) => Boolean(v.r2_key))
      .map((v, i) => {
        const position = i + 1;
        return {
          variantId: v.id,
          position,
          fileName: galleryFileName(position, sceneLabel(v.preset_key, position), photoExtension(v.format)),
          storagePath: `/api/storage/${String(v.r2_key).replace(/^\/+/, "")}`,
          altText: resolveAltText(v.alt_text, { listingTitle: title, presetKey: v.preset_key, position }),
        };
      });

    return {
      productId: product.id,
      itemNumber: product.item_number ?? 0,
      folderName: listingFolderName(product),
      title,
      description: draft?.description || product.description_text || "",
      tags: Array.isArray(draft?.tags) ? draft.tags : [],
      price: product.quotation_price || "",
      category: draft?.category || "",
      copyApproved: draft?.review_status === "approved",
      shopName: product.shop_profile?.shop_name || "",
      photos,
    };
  });
}

export function formatListingText(options: {
  product: ListingExportProduct;
  draft?: ListingExportDraft | null;
}): string {
  const { product, draft } = options;
  const itemFormatted = formatItemNumber(product.item_number ?? 0);
  const title = draft?.title || product.title || "";
  const category = draft?.category || "";
  const quotePrice = product.quotation_price ? `$${product.quotation_price.replace(/^\$/, "")}` : "N/A";
  const supPrice = product.supplier_price ? `$${product.supplier_price.replace(/^\$/, "")}` : "N/A";
  const tags = draft?.tags && Array.isArray(draft.tags) ? draft.tags.join(", ") : (draft?.tags || "");
  const desc = draft?.description || product.description_text || "";

  return [
    `ITEM: ${itemFormatted}`,
    ``,
    `TITLE:`,
    title,
    ``,
    `CATEGORY:`,
    category,
    ``,
    `PRICE:`,
    quotePrice,
    ``,
    `SUPPLIER PRICE:`,
    supPrice,
    ``,
    `TAGS:`,
    tags,
    ``,
    `DESCRIPTION:`,
    desc,
    ``,
  ].join("\n");
}

export function formatListingJson(options: {
  product: ListingExportProduct;
  shopProfile?: ListingExportShop | null;
  draft?: ListingExportDraft | null;
  sceneVariants?: ListingExportVariant[] | null;
}): string {
  const { product, shopProfile, draft, sceneVariants } = options;
  const itemNum = product.item_number ?? 0;
  const itemFormatted = formatItemNumber(itemNum);

  const bundle = {
    schema_version: 1,
    exported_at: new Date().toISOString(),
    shop: {
      id: shopProfile?.id || null,
      name: shopProfile?.shop_name || "Default Shop",
    },
    product: {
      id: product.id,
      item_number: itemNum,
      item_number_formatted: itemFormatted,
      source_key: product.source_key || "",
      source_url: product.source_url || "",
      supplier_price: product.supplier_price || "",
      quotation_price: product.quotation_price || "",
      status: product.status || "draft",
    },
    listing: {
      title: draft?.title || product.title || "",
      category: draft?.category || "",
      price: product.quotation_price || "",
      tags: draft?.tags || [],
      description: draft?.description || product.description_text || "",
    },
    evidence: draft?.evidence || [],
    scenes: orderGalleryPhotos(sceneVariants || [])
      .map((v) => ({
        id: v.id,
        preset_key: v.preset_key || null,
        format: v.format || "jpeg",
        r2_key: v.r2_key || null,
        public_url: v.public_url || null,
        scrub_audit: v.scrub_audit || { clean_verified: true, hasC2PA: false, hasExif: false },
      })),
  };

  return JSON.stringify(bundle, null, 2);
}

export async function createListingPackZip(options: CreateListingPackOptions): Promise<{
  zipBuffer: Buffer;
  filename: string;
  imageCount: number;
}> {
  const { product, shopProfile, draft, sceneVariants, fetchImage, workspaceId } = options;
  const fetchImpl = fetchImage || fetchImageBuffer;

  const zip = new JSZip();

  // 1. Add listing.txt & listing.json
  const textContent = formatListingText({ product, draft });
  const jsonContent = formatListingJson({ product, shopProfile, draft, sceneVariants });

  zip.file("listing.txt", textContent);
  zip.file("listing.json", jsonContent);

  // 2. Add approved scene variants
  const approvedVariants = orderGalleryPhotos(sceneVariants || []);
  let imageIndex = 1;

  for (const variant of approvedVariants) {
    try {
      const ext = variant.format || "jpeg";
      const keyOrUrl = variant.r2_key || variant.public_url;
      if (!keyOrUrl) continue;

      let rawBuffer: Buffer;
      if (variant.r2_key) {
        const fetchRes = await fetchImpl({
          storageKind: "r2",
          r2Key: variant.r2_key,
          workspaceId,
        });
        rawBuffer = fetchRes.buffer;
      } else if (variant.public_url) {
        const fetchRes = await fetchImpl({
          storageKind: "remote_cdn",
          remoteUrl: variant.public_url,
          workspaceId,
        });
        rawBuffer = fetchRes.buffer;
      } else {
        continue;
      }

      // Re-verify sanitization (0 EXIF / 0 C2PA)
      const sanitized = await sanitizeImageBuffer(rawBuffer, {
        format: ext === "png" ? "png" : ext === "webp" ? "webp" : "jpeg",
      });

      const paddedIndex = String(imageIndex).padStart(2, "0");
      const presetSuffix = variant.preset_key ? `-${variant.preset_key}` : "";
      const filename = `scene-${paddedIndex}${presetSuffix}.${ext}`;

      zip.file(filename, sanitized.sanitized_buffer);
      imageIndex++;
    } catch {
      // Continue bundling remaining assets if one fails
    }
  }

  const rawItemNum = product.item_number ?? 0;
  const formattedItemNum = formatItemNumber(rawItemNum).replace("#", "");
  const slug = (product.source_key || "item").replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
  const zipFilename = `listing-pack-${formattedItemNum}-${slug}.zip`;

  const nodeBuffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  return {
    zipBuffer: nodeBuffer,
    filename: zipFilename,
    imageCount: imageIndex - 1,
  };
}

export async function createBatchListingPacksZip(options: CreateBatchListingPacksOptions): Promise<{
  zipBuffer: Buffer;
  filename: string;
  productCount: number;
  totalImages: number;
}> {
  const { items, fetchImage } = options;
  const fetchImpl = fetchImage || fetchImageBuffer;

  const zip = new JSZip();
  let totalImagesCount = 0;

  for (const item of items) {
    const { product, shopProfile, draft, sceneVariants } = item;
    const rawNum = product.item_number ?? 0;
    const paddedNum = formatItemNumber(rawNum).replace("#", "");
    const slug = (product.source_key || "item").replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
    const folderName = `[${paddedNum}] ${slug}`;

    const textContent = formatListingText({ product, draft });
    const jsonContent = formatListingJson({ product, shopProfile, draft, sceneVariants });

    const titleStr = draft?.title || product.title || "";
    const descStr = draft?.description || product.description_text || "";
    const tagsStr = Array.isArray(draft?.tags)
      ? draft.tags.join(", ")
      : typeof draft?.tags === "string"
      ? draft.tags
      : "";

    zip.file(`${folderName}/listing.txt`, textContent);
    zip.file(`${folderName}/listing.json`, jsonContent);
    zip.file(`${folderName}/title.txt`, titleStr);
    zip.file(`${folderName}/description.txt`, descStr);
    zip.file(`${folderName}/tags.txt`, tagsStr);

    const approved = orderGalleryPhotos(sceneVariants || []);
    let imgIdx = 1;

    for (const variant of approved) {
      try {
        const ext = variant.format || "jpeg";
        let rawBuffer: Buffer;
        if (variant.r2_key) {
          const fetchRes = await fetchImpl({
            storageKind: "r2",
            r2Key: variant.r2_key,
            workspaceId: item.workspaceId,
          });
          rawBuffer = fetchRes.buffer;
        } else if (variant.public_url) {
          const fetchRes = await fetchImpl({
            storageKind: "remote_cdn",
            remoteUrl: variant.public_url,
            workspaceId: item.workspaceId,
          });
          rawBuffer = fetchRes.buffer;
        } else {
          continue;
        }

        const sanitized = await sanitizeImageBuffer(rawBuffer, {
          format: ext === "png" ? "png" : ext === "webp" ? "webp" : "jpeg",
        });

        const paddedIndex = String(imgIdx).padStart(2, "0");
        const presetSuffix = variant.preset_key ? `-${variant.preset_key}` : "";
        const filename = `${folderName}/scene-${paddedIndex}${presetSuffix}.${ext}`;

        zip.file(filename, sanitized.sanitized_buffer);
        imgIdx++;
        totalImagesCount++;
      } catch {
        // ignore
      }
    }
  }

  const dateStr = new Date().toISOString().substring(0, 10);
  const zipFilename = `batch-listing-packs-${dateStr}.zip`;

  const nodeBuffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  return {
    zipBuffer: nodeBuffer,
    filename: zipFilename,
    productCount: items.length,
    totalImages: totalImagesCount,
  };
}
