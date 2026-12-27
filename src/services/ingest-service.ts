import type { Db } from "./errors";
import type { Database, Json } from "@/lib/database.types";
import { NotFoundError, UnsupportedImageSourceError, ValidationError } from "./errors";
import { getStorageService } from "./storage-service";
import { assertWorkspaceHasRoom } from "./storage-quota-service";
import { cleanUploadedPhoto } from "./image-metadata-scrubber";
import { normalizeSupplierImageUrl } from "@/lib/image-fetch";
import { ilikeContainsFilter } from "@/lib/postgrest-search";
import {
  formatItemNumber,
  extractAliExpressId,
  cleanProductSourceUrl,
} from "@/lib/domain/item-numbering";

export interface IngestAliExpressParams {
  workspaceId: string;
  shopProfileId: string;
  sourceUrl?: string;
  sourceProductId?: string;
  title?: string;
  supplierPrice?: string;
  quotationPrice?: string;
  specs?: Record<string, unknown>;
  descriptionText?: string;
  mainImages: string[];
  variationImages?: Array<{ url: string; name?: string }>;
  descriptionImages?: string[];
  notes?: string;
  overwriteIfExists?: boolean;
}

export interface IngestManualParams {
  workspaceId: string;
  shopProfileId: string;
  title?: string;
  notes?: string;
  sourceUrl?: string;
  supplierPrice?: string;
  descriptionText?: string;
  specs?: Record<string, unknown>;
  referenceIndex?: number;
  sizingIndices?: number[];
  files: Array<{
    filename: string;
    buffer: Buffer | Uint8Array;
    contentType?: string;
  }>;
}

export interface SourceProductRecord {
  id: string;
  workspace_id: string;
  shop_profile_id: string;
  item_number: number;
  source_key: string;
  source_url: string | null;
  source_product_id: string | null;
  source_domain: string | null;
  title: string;
  supplier_price: string | null;
  quotation_price: string | null;
  custom_listing_price?: string | null;
  specs: Record<string, unknown>;
  description_text: string;
  reference_image_id: string | null;
  sizing_image_ids?: string[];
  notes: string;
  status: "draft" | "approved" | "published" | "archived" | "rejected";
  edited_photos_ready: boolean;
  last_synced_at: string | null;
  trashed_at: string | null;
  product_group_id?: string | null;
  cloned_from_product_id?: string | null;
  created_at: string;
}

export interface ProductImageRecord {
  id: string;
  product_id: string;
  workspace_id: string;
  role: "main" | "variation" | "description";
  sort_index: number;
  storage_kind: "remote_cdn" | "r2";
  remote_url: string | null;
  r2_key: string | null;
  variation_name: string | null;
}

export interface IngestResult {
  product: SourceProductRecord;
  itemNumber: string;
  isDuplicate: boolean;
  wasRestored?: boolean;
  imageCounts: {
    main: number;
    variation: number;
    description: number;
  };
}

export interface ProductWithDetails extends SourceProductRecord {
  itemNumberFormatted: string;
  imageCounts: {
    main: number;
    variation: number;
    description: number;
  };
  thumbnailUrl: string | null;
  images?: ProductImageRecord[];
}

function keepAllowed(urls: string[]): string[] {
  return urls.flatMap((u) => {
    const url = normalizeSupplierImageUrl(u);
    return url ? [url] : [];
  });
}

export async function ingestAliExpressProduct(
  db: Db,
  params: IngestAliExpressParams
): Promise<IngestResult> {
  const {
    workspaceId,
    shopProfileId,
    sourceUrl,
    title = "",
    supplierPrice,
    quotationPrice,
    specs = {},
    descriptionText = "",
    notes = "",
  } = params;

  // Same allowlist the server uses when it later fetches these images, so a
  // bad remote_url never gets written through the app. `http:`/protocol-relative
  // supplier URLs are upgraded to https; anything still outside the allowlist is
  // dropped one by one. Only a product whose main images all fail is refused.
  const rawMainImages = params.mainImages ?? [];
  const mainImages = keepAllowed(rawMainImages);
  const variationImages = (params.variationImages ?? []).flatMap((v) => {
    const url = normalizeSupplierImageUrl(v.url);
    return url ? [{ ...v, url }] : [];
  });
  const descriptionImages = keepAllowed(params.descriptionImages ?? []);
  if (rawMainImages.length > 0 && mainImages.length === 0) {
    throw new UnsupportedImageSourceError(
      "Image URLs must be https links on a supported supplier CDN"
    );
  }

  const rawUrl = sourceUrl || "";
  const extractedId = params.sourceProductId || extractAliExpressId(rawUrl) || "unknown";
  const canonicalUrl = rawUrl ? cleanProductSourceUrl(rawUrl) : null;
  const sourceKey = `aliexpress:${extractedId}`;

  // Check if product already exists in this shop profile
  const { data: existing } = await db
    .from("source_products")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("shop_profile_id", shopProfileId)
    .eq("source_key", sourceKey)
    .maybeSingle();

  if (existing && !existing.trashed_at && !params.overwriteIfExists) {
    const { count: mainCount } = await db
      .from("product_images")
      .select("*", { count: "exact", head: true })
      .eq("product_id", existing.id)
      .eq("role", "main");
    const { count: varCount } = await db
      .from("product_images")
      .select("*", { count: "exact", head: true })
      .eq("product_id", existing.id)
      .eq("role", "variation");
    const { count: descCount } = await db
      .from("product_images")
      .select("*", { count: "exact", head: true })
      .eq("product_id", existing.id)
      .eq("role", "description");

    return {
      product: existing as SourceProductRecord,
      itemNumber: formatItemNumber(existing.item_number),
      isDuplicate: true,
      imageCounts: {
        main: mainCount || 0,
        variation: varCount || 0,
        description: descCount || 0,
      },
    };
  }

  if (existing && existing.trashed_at) {
    const restoreImageRows: Array<{
      product_id: string;
      workspace_id: string;
      role: "main" | "variation" | "description";
      sort_index: number;
      storage_kind: "remote_cdn";
      remote_url: string;
      r2_key: null;
      variation_name: string | null;
    }> = [];

    mainImages.forEach((url, i) => {
      restoreImageRows.push({
        product_id: existing.id,
        workspace_id: workspaceId,
        role: "main",
        sort_index: i,
        storage_kind: "remote_cdn",
        remote_url: url,
        r2_key: null,
        variation_name: null,
      });
    });

    variationImages.forEach((v, i) => {
      restoreImageRows.push({
        product_id: existing.id,
        workspace_id: workspaceId,
        role: "variation",
        sort_index: mainImages.length + i,
        storage_kind: "remote_cdn",
        remote_url: v.url,
        r2_key: null,
        variation_name: v.name || null,
      });
    });

    descriptionImages.forEach((url, i) => {
      restoreImageRows.push({
        product_id: existing.id,
        workspace_id: workspaceId,
        role: "description",
        sort_index: mainImages.length + variationImages.length + i,
        storage_kind: "remote_cdn",
        remote_url: url,
        r2_key: null,
        variation_name: null,
      });
    });

    let restoredRefImageId: string | null = null;

    if (restoreImageRows.length > 0) {
      await db
        .from("source_products")
        .update({ reference_image_id: null })
        .eq("id", existing.id);

      const deleteOldImages = await db
        .from("product_images")
        .delete()
        .eq("product_id", existing.id)
        .eq("storage_kind", "remote_cdn");

      if (deleteOldImages.error) {
        throw new Error(`Failed to clear trashed remote images: ${deleteOldImages.error.message}`);
      }

      const insertRestoredImages = await db
        .from("product_images")
        .insert(restoreImageRows)
        .select();

      if (insertRestoredImages.error) {
        throw new Error(`Failed to insert restored product images: ${insertRestoredImages.error.message}`);
      }

      const firstMain = (insertRestoredImages.data as ProductImageRecord[]).find(
        (img) => img.role === "main"
      );
      restoredRefImageId = firstMain?.id || insertRestoredImages.data[0]?.id || null;
    }

    const updateFields: Record<string, unknown> = {
      trashed_at: null,
      status: "draft",
      title: title || existing.title,
      source_url: canonicalUrl || existing.source_url,
      supplier_price: supplierPrice || existing.supplier_price,
      specs: Object.keys(specs).length > 0 ? specs : existing.specs,
      description_text: descriptionText || existing.description_text,
    };
    if (restoredRefImageId) {
      updateFields.reference_image_id = restoredRefImageId;
    }

    const restoredUpdate = await db
      .from("source_products")
      .update(updateFields as Database["public"]["Tables"]["source_products"]["Update"])
      .eq("id", existing.id)
      .select()
      .single();

    if (restoredUpdate.error || !restoredUpdate.data) {
      throw new Error(`Failed to restore trashed product: ${restoredUpdate.error?.message}`);
    }

    let finalCounts = {
      main: mainImages.length,
      variation: variationImages.length,
      description: descriptionImages.length,
    };

    if (restoreImageRows.length === 0) {
      const [{ count: mainCount }, { count: varCount }, { count: descCount }] = await Promise.all([
        db
          .from("product_images")
          .select("*", { count: "exact", head: true })
          .eq("product_id", existing.id)
          .eq("role", "main"),
        db
          .from("product_images")
          .select("*", { count: "exact", head: true })
          .eq("product_id", existing.id)
          .eq("role", "variation"),
        db
          .from("product_images")
          .select("*", { count: "exact", head: true })
          .eq("product_id", existing.id)
          .eq("role", "description"),
      ]);
      finalCounts = {
        main: mainCount || 0,
        variation: varCount || 0,
        description: descCount || 0,
      };
    }

    return {
      product: restoredUpdate.data as SourceProductRecord,
      itemNumber: formatItemNumber(existing.item_number),
      isDuplicate: false,
      wasRestored: true,
      imageCounts: finalCounts,
    };
  }

  // Atomically assign next item number
  const nextItemRpc = await db.rpc("next_item_number", {
    p_shop_profile_id: shopProfileId,
  });

  if (nextItemRpc.error) {
    throw new Error(`Failed to assign next item number: ${nextItemRpc.error.message}`);
  }

  const itemNumber = nextItemRpc.data as number;

  // Insert source_products row
  const productInsert = await db
    .from("source_products")
    .insert({
      workspace_id: workspaceId,
      shop_profile_id: shopProfileId,
      item_number: itemNumber,
      source_key: sourceKey,
      source_url: canonicalUrl,
      source_product_id: extractedId,
      source_domain: "aliexpress.com",
      title,
      supplier_price: supplierPrice || null,
      quotation_price: quotationPrice || null,
      specs: specs as NonNullable<Json>,
      description_text: descriptionText,
      notes,
      status: "draft",
    })
    .select()
    .single();

  if (productInsert.error || !productInsert.data) {
    throw new Error(`Failed to insert product: ${productInsert.error?.message}`);
  }

  const product = productInsert.data as SourceProductRecord;

  // Insert image rows (storage_kind = 'remote_cdn')
  const imageRows: Array<{
    product_id: string;
    workspace_id: string;
    role: "main" | "variation" | "description";
    sort_index: number;
    storage_kind: "remote_cdn";
    remote_url: string;
    r2_key: null;
    variation_name: string | null;
  }> = [];

  mainImages.forEach((url, i) => {
    imageRows.push({
      product_id: product.id,
      workspace_id: workspaceId,
      role: "main",
      sort_index: i,
      storage_kind: "remote_cdn",
      remote_url: url,
      r2_key: null,
      variation_name: null,
    });
  });

  variationImages.forEach((v, i) => {
    imageRows.push({
      product_id: product.id,
      workspace_id: workspaceId,
      role: "variation",
      sort_index: mainImages.length + i,
      storage_kind: "remote_cdn",
      remote_url: v.url,
      r2_key: null,
      variation_name: v.name || null,
    });
  });

  descriptionImages.forEach((url, i) => {
    imageRows.push({
      product_id: product.id,
      workspace_id: workspaceId,
      role: "description",
      sort_index: mainImages.length + variationImages.length + i,
      storage_kind: "remote_cdn",
      remote_url: url,
      r2_key: null,
      variation_name: null,
    });
  });

  let referenceImageId: string | null = null;

  if (imageRows.length > 0) {
    const imagesInsert = await db
      .from("product_images")
      .insert(imageRows)
      .select();

    if (imagesInsert.error) {
      throw new Error(`Failed to insert product images: ${imagesInsert.error.message}`);
    }

    // Default reference image is the first main image (or first image)
    const firstMain = (imagesInsert.data as ProductImageRecord[]).find(
      (img) => img.role === "main"
    );
    referenceImageId = firstMain?.id || imagesInsert.data[0]?.id || null;

    if (referenceImageId) {
      await db
        .from("source_products")
        .update({ reference_image_id: referenceImageId })
        .eq("id", product.id);
      product.reference_image_id = referenceImageId;
    }
  }

  return {
    product,
    itemNumber: formatItemNumber(itemNumber),
    isDuplicate: false,
    imageCounts: {
      main: mainImages.length,
      variation: variationImages.length,
      description: descriptionImages.length,
    },
  };
}

function deriveSourceDomain(sourceUrl?: string): string {
  if (!sourceUrl) return "manual";
  try {
    const parsed = new URL(sourceUrl.trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.hostname.replace(/^www\./i, "") || "manual";
    }
  } catch {
    // Ignore malformed URLs and fall back to "manual"
  }
  return "manual";
}

export async function ingestManualProduct(
  db: Db,
  params: IngestManualParams
): Promise<IngestResult> {
  const {
    workspaceId,
    shopProfileId,
    title = "Manual Product",
    notes = "",
    sourceUrl,
    supplierPrice,
    descriptionText = "",
    specs = {},
    referenceIndex = 0,
    sizingIndices = [],
    files,
  } = params;

  if (!files || files.length === 0) {
    throw new ValidationError("At least one photo file is required for manual product ingestion");
  }

  // An unreadable photo or a full Workspace must never leave an empty product:
  // clean and check before any insert. One at a time, as decoding is memory-heavy.
  const photos: Awaited<ReturnType<typeof cleanUploadedPhoto>>[] = [];
  for (const file of files) photos.push(await cleanUploadedPhoto(file.buffer));

  const storage = getStorageService();
  await assertWorkspaceHasRoom(
    storage,
    workspaceId,
    photos.reduce((sum, p) => sum + p.buffer.byteLength, 0)
  );

  // Atomically assign next item number
  const nextItemRpc = await db.rpc("next_item_number", {
    p_shop_profile_id: shopProfileId,
  });

  if (nextItemRpc.error) {
    throw new Error(`Failed to assign next item number: ${nextItemRpc.error.message}`);
  }

  const itemNumber = nextItemRpc.data as number;
  const cleanUrl = sourceUrl?.trim() ? cleanProductSourceUrl(sourceUrl.trim()) : null;
  const sourceDomain = deriveSourceDomain(sourceUrl);

  // Create product record first
  const productInsert = await db
    .from("source_products")
    .insert({
      workspace_id: workspaceId,
      shop_profile_id: shopProfileId,
      item_number: itemNumber,
      source_key: `manual:${crypto.randomUUID()}`,
      source_url: cleanUrl,
      source_domain: sourceDomain,
      title,
      supplier_price: supplierPrice?.trim() || null,
      specs: specs as NonNullable<Json>,
      description_text: descriptionText,
      notes,
      status: "draft",
    })
    .select()
    .single();

  if (productInsert.error || !productInsert.data) {
    throw new Error(`Failed to insert product: ${productInsert.error?.message}`);
  }

  const product = productInsert.data as SourceProductRecord;

  // Upload each file to Cloudflare R2 and build product_images rows
  const imageRows: Array<{
    product_id: string;
    workspace_id: string;
    role: "main";
    sort_index: number;
    storage_kind: "r2";
    remote_url: null;
    r2_key: string;
    variation_name: null;
  }> = [];

  for (let i = 0; i < files.length; i++) {
    const photo = photos[i];
    const r2Key = rawImageKey(workspaceId, product.id, i, files[i].filename, photo.ext);

    await storage.upload({
      key: r2Key,
      body: photo.buffer,
      contentType: photo.contentType,
    });

    imageRows.push({
      product_id: product.id,
      workspace_id: workspaceId,
      role: "main",
      sort_index: i,
      storage_kind: "r2",
      remote_url: null,
      r2_key: r2Key,
      variation_name: null,
    });
  }

  const imagesInsert = await db.from("product_images").insert(imageRows).select();

  if (imagesInsert.error) {
    throw new Error(`Failed to insert product images: ${imagesInsert.error.message}`);
  }

  const insertedImages = imagesInsert.data as unknown as ProductImageRecord[];
  const chosenRef =
    insertedImages[referenceIndex] || insertedImages[0];
  const referenceImageId = chosenRef?.id || null;
  const sizingImageIds = Array.from(
    new Set(
      (sizingIndices ?? [])
        .map((idx) => insertedImages[idx]?.id)
        .filter((id): id is string => Boolean(id))
    )
  ).slice(0, 5);

  if (referenceImageId || sizingImageIds.length > 0) {
    const productPatch: Database["public"]["Tables"]["source_products"]["Update"] = {};
    if (referenceImageId) {
      productPatch.reference_image_id = referenceImageId;
      product.reference_image_id = referenceImageId;
    }
    if (sizingImageIds.length > 0) {
      productPatch.sizing_image_ids = sizingImageIds;
      product.sizing_image_ids = sizingImageIds;
    }
    await db
      .from("source_products")
      .update(productPatch)
      .eq("id", product.id);
  }

  return {
    product,
    itemNumber: formatItemNumber(itemNumber),
    isDuplicate: false,
    imageCounts: {
      main: files.length,
      variation: 0,
      description: 0,
    },
  };
}

function rawImageKey(
  workspaceId: string,
  productId: string,
  sortIndex: number,
  filename: string,
  ext: string
): string {
  const cleanName = filename.replace(/\.[^.]*$/, "").replace(/[^a-zA-Z0-9._-]/g, "_");
  return `workspaces/${workspaceId}/products/${productId}/raw/${sortIndex}_${cleanName}.${ext}`;
}

export interface AddManualProductImageParams {
  workspaceId: string;
  productId: string;
  /** Position among the product's main images; defaults to after the last one. */
  sortIndex?: number;
  /** Make this image the product's reference image. */
  setAsReference?: boolean;
  /** Pin this image as a sizing/dimension reference for full-res AI zoom-in. */
  isSizing?: boolean;
  file: IngestManualParams["files"][number];
}

/**
 * Adds one raw photo to an existing Source Product. Harvest creates the
 * product with the first photo, then sends the rest one request each so no
 * request exceeds Vercel's 4.5 MB body limit.
 */
export async function addManualProductImage(
  db: Db,
  params: AddManualProductImageParams
): Promise<ProductImageRecord> {
  const { workspaceId, productId, file, setAsReference = false, isSizing = false } = params;

  const { data: product, error: productErr } = await db
    .from("source_products")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .maybeSingle();
  if (productErr || !product) {
    throw new NotFoundError("Product");
  }

  let sortIndex = params.sortIndex;
  if (sortIndex === undefined) {
    const { data: last } = await db
      .from("product_images")
      .select("sort_index")
      .eq("product_id", productId)
      .order("sort_index", { ascending: false })
      .limit(1)
      .maybeSingle();
    sortIndex = last ? (last.sort_index as number) + 1 : 0;
  }

  const photo = await cleanUploadedPhoto(file.buffer);
  const r2Key = rawImageKey(workspaceId, productId, sortIndex, file.filename, photo.ext);
  await getStorageService().upload({
    key: r2Key,
    body: photo.buffer,
    contentType: photo.contentType,
  });

  const { data: image, error: insertErr } = await db
    .from("product_images")
    .insert({
      product_id: productId,
      workspace_id: workspaceId,
      role: "main",
      sort_index: sortIndex,
      storage_kind: "r2",
      remote_url: null,
      r2_key: r2Key,
      variation_name: null,
    })
    .select()
    .single();
  if (insertErr || !image) {
    throw new Error(`Failed to insert product image: ${insertErr?.message}`);
  }

  if (setAsReference) {
    await setReferenceImage(db, workspaceId, productId, image.id);
  }

  if (isSizing) {
    const { data: cur } = await db
      .from("source_products")
      .select("sizing_image_ids")
      .eq("workspace_id", workspaceId)
      .eq("id", productId)
      .maybeSingle();
    const existing = Array.isArray((cur as { sizing_image_ids?: unknown } | null)?.sizing_image_ids)
      ? ((cur as { sizing_image_ids: string[] }).sizing_image_ids)
      : [];
    const nextSizing = Array.from(new Set([...existing, image.id])).slice(0, 5);
    await db
      .from("source_products")
      .update({ sizing_image_ids: nextSizing })
      .eq("workspace_id", workspaceId)
      .eq("id", productId);
  }

  return image as ProductImageRecord;
}

export interface ListSourceProductsParams {
  workspaceId: string;
  shopProfileId: string;
  search?: string;
  status?: string; // 'all' | 'active' | 'draft' | 'approved' | 'published' | 'archived' | 'rejected' | 'trashed'
  includeAllStatuses?: boolean;
  summaryOnly?: boolean;
}

const SUMMARY_PRODUCT_COLUMNS =
  "id, workspace_id, shop_profile_id, item_number, source_key, source_url, source_product_id, source_domain, title, supplier_price, quotation_price, custom_listing_price, reference_image_id, product_group_id, cloned_from_product_id, notes, status, edited_photos_ready, last_synced_at, trashed_at, created_at, product_images(*)";

export async function listSourceProducts(
  db: Db,
  params: ListSourceProductsParams
): Promise<ProductWithDetails[]> {
  const { workspaceId, shopProfileId, search, status, includeAllStatuses, summaryOnly } = params;

  let query = db
    .from("source_products")
    .select(summaryOnly ? SUMMARY_PRODUCT_COLUMNS : "*, product_images(*)")
    .eq("workspace_id", workspaceId)
    .eq("shop_profile_id", shopProfileId);

  if (!includeAllStatuses) {
    if (status === "trashed") {
      query = query.not("trashed_at", "is", null);
    } else {
      query = query.is("trashed_at", null);
      if (status && status !== "all" && status !== "active") {
        query = query.eq("status", status);
      }
    }
  }

  if (search && search.trim()) {
    const s = search.trim();
    // Search by title or source_key or source_url
    query = query.or(ilikeContainsFilter(["title", "source_key", "source_url"], s));
  }

  query = query.order("item_number", { ascending: false });

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to list products: ${error.message}`);
  }

  const storage = getStorageService();

  return (data || []).map((row: any) => {
    const images: ProductImageRecord[] = row.product_images || [];
    let mainCount = 0;
    let varCount = 0;
    let descCount = 0;

    let thumbnailUrl: string | null = null;
    const refImage = images.find((img) => img.id === row.reference_image_id);
    const primaryImage = refImage || images.find((img) => img.role === "main") || images[0];

    if (primaryImage) {
      if (primaryImage.storage_kind === "remote_cdn") {
        thumbnailUrl = primaryImage.remote_url;
      } else if (primaryImage.storage_kind === "r2" && primaryImage.r2_key) {
        thumbnailUrl = storage.getPublicUrl(primaryImage.r2_key);
      }
    }

    images.forEach((img) => {
      if (img.role === "main") mainCount++;
      else if (img.role === "variation") varCount++;
      else if (img.role === "description") descCount++;
    });

    const { product_images: _, ...productFields } = row;
    const baseProduct = productFields as SourceProductRecord;

    return {
      ...baseProduct,
      specs: baseProduct.specs ?? {},
      description_text: baseProduct.description_text ?? "",
      itemNumberFormatted: formatItemNumber(row.item_number),
      imageCounts: {
        main: mainCount,
        variation: varCount,
        description: descCount,
      },
      thumbnailUrl,
      images,
    };
  });
}

export async function softDeleteProduct(
  db: Db,
  workspaceId: string,
  productId: string,
  trashed: boolean
): Promise<void> {
  const trashedAt = trashed ? new Date().toISOString() : null;
  const { error, data } = await db
    .from("source_products")
    .update({ trashed_at: trashedAt })
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    throw new NotFoundError("Product");
  }
}

export async function setReferenceImage(
  db: Db,
  workspaceId: string,
  productId: string,
  imageId: string
): Promise<void> {
  const { error, data } = await db
    .from("source_products")
    .update({ reference_image_id: imageId })
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    throw new NotFoundError("Product");
  }
}

export async function updateProduct(
  db: Db,
  workspaceId: string,
  productId: string,
  patch: Partial<SourceProductRecord>
): Promise<SourceProductRecord> {
  const allowedUpdates: Record<string, unknown> = {};
  if (patch.title !== undefined) allowedUpdates.title = patch.title;
  if (patch.quotation_price !== undefined) allowedUpdates.quotation_price = patch.quotation_price;
  if (patch.custom_listing_price !== undefined) {
    if (patch.custom_listing_price === null) {
      allowedUpdates.custom_listing_price = null;
    } else if (typeof patch.custom_listing_price === "string") {
      const trimmed = patch.custom_listing_price.trim();
      allowedUpdates.custom_listing_price = trimmed === "" ? null : trimmed.slice(0, 64);
    } else {
      throw new ValidationError("custom_listing_price must be a string or null");
    }
  }
  if (patch.supplier_price !== undefined) allowedUpdates.supplier_price = patch.supplier_price;
  if (patch.status !== undefined) allowedUpdates.status = patch.status;
  if (patch.notes !== undefined) allowedUpdates.notes = patch.notes;
  if (patch.reference_image_id !== undefined) allowedUpdates.reference_image_id = patch.reference_image_id;
  if (Array.isArray(patch.sizing_image_ids)) {
    allowedUpdates.sizing_image_ids = Array.from(
      new Set(
        patch.sizing_image_ids
          .map((id) => String(id || "").trim())
          .filter(Boolean)
      )
    ).slice(0, 5);
  }
  if (patch.edited_photos_ready !== undefined) allowedUpdates.edited_photos_ready = patch.edited_photos_ready;
  if (patch.last_synced_at !== undefined) allowedUpdates.last_synced_at = patch.last_synced_at;

  const { error, data } = await db
    .from("source_products")
    .update(allowedUpdates as Database["public"]["Tables"]["source_products"]["Update"])
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .select()
    .maybeSingle();

  if (error || !data) {
    throw new NotFoundError("Product");
  }

  return data as SourceProductRecord;
}

export async function getSourceProduct(
  db: Db,
  workspaceId: string,
  productId: string
): Promise<ProductWithDetails> {
  const { data, error } = await db
    .from("source_products")
    .select("*, product_images(*)")
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .maybeSingle();

  if (error || !data) {
    throw new NotFoundError("Product");
  }

  const storage = getStorageService();
  const images = ((data.product_images || []) as unknown as ProductImageRecord[]).sort(
    (a, b) => a.sort_index - b.sort_index
  );

  let mainCount = 0;
  let varCount = 0;
  let descCount = 0;

  for (const img of images) {
    if (img.role === "main") mainCount++;
    else if (img.role === "variation") varCount++;
    else if (img.role === "description") descCount++;
  }

  const refImage = images.find((img) => img.id === data.reference_image_id);
  const primaryImage = refImage || images.find((img) => img.role === "main") || images[0];

  let thumbnailUrl: string | null = null;
  if (primaryImage) {
    thumbnailUrl =
      primaryImage.storage_kind === "remote_cdn"
        ? primaryImage.remote_url
        : primaryImage.r2_key
        ? storage.getPublicUrl(primaryImage.r2_key)
        : null;
  }

  const resolvedImages = images.map((img) => ({
    ...img,
    url:
      img.storage_kind === "remote_cdn"
        ? img.remote_url || ""
        : img.r2_key
        ? storage.getPublicUrl(img.r2_key)
        : "",
  }));

  return {
    ...(data as unknown as SourceProductRecord),
    itemNumberFormatted: formatItemNumber(data.item_number),
    imageCounts: {
      main: mainCount,
      variation: varCount,
      description: descCount,
    },
    thumbnailUrl,
    images: resolvedImages,
  };
}
