import type { SupabaseClient } from "@supabase/supabase-js";
import {
  APPS_SCRIPT_WEBHOOK_HINT,
  fetchAppsScriptWebhook,
  isAppsScriptWebhookUrl,
} from "@/lib/apps-script-webhook";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import {
  normalizePricingRounding,
  resolveListingPrice,
  type PricingRounding,
} from "@/lib/domain/pricing";
import type { ListingStatusOption } from "@/lib/export/google-apps-script-template";
import { buildSignedStorageUrl } from "@/lib/storage-links";
import { NotFoundError, ValidationError, type Db } from "./errors";
import {
  listingFolderName,
  listingGalleryPhotos,
  type ListingExportVariant,
  type ListingGalleryPhoto,
} from "./listing-pack-export-service";
import { loadSheetsProducts } from "./product-status-service";

/** One photo for the Apps Script to save in Drive. `url` is signed and short-lived. */
export interface SheetPhoto {
  position: number;
  file_name: string;
  variant_id: string;
  url: string;
  alt_text: string;
}

export interface GoogleSheets13ColumnRow {
  // 1. ID
  id: string;
  item_number: string;
  item_numeric: number;

  // 2. Title
  title: string;
  sourceTitle: string;
  scrapedTitle: string;

  // 3. Link
  link: string;
  source_url: string;
  sourceUrl: string;

  // 4. Edited Photo Ready?
  edited_photo_ready: boolean;
  editedPhotoReady: boolean;

  // 5. Status
  status: ListingStatusOption;
  published: boolean;

  // 6. Category
  category: string;
  etsyCategory: string;

  // 7. Etsy Title
  etsy_title: string;
  etsyTitle: string;

  // 8. Description
  description: string;
  etsyDescription: string;

  // 9. Tags
  tags: string;
  etsyTags: string;
  tags_array: string[];

  // 10. Aliexpress Price
  aliexpress_price: string;
  aliexpressPrice: string;
  supplier_price: string;

  // 11. Quotation Price
  quotation_price: string;
  quotationPrice: string;

  // 12. Folder Name
  folder_name: string;
  folderName: string;

  // 13. Last Synced
  last_synced: string;
  exported_at: string;

  // Added for script v4. A v3 script reads only the fields it knows, so it
  // ignores these and keeps writing its 13 columns.
  payload_version: 4;
  photo_folder: string;
  /** Left out when links cannot be signed; the script then leaves Drive alone. */
  photos?: SheetPhoto[];
  alt_texts: string;
  listing_price: string;
  listingPrice: string;

  // Multi-Shop routing fields
  shop_name: string;
  sheet_name: string;
  target_sheet: string;
  workspace_name?: string;
  action: "upsert";
}

export interface BuildPayloadOptions {
  product: {
    id: string;
    item_number: number | null | undefined;
    source_key?: string | null;
    source_url?: string | null;
    title: string;
    supplier_price?: string | null;
    quotation_price?: string | null;
    custom_listing_price?: string | null;
    description_text?: string | null;
    status?: string | null;
    edited_photos_ready?: boolean | null;
    last_synced_at?: string | null;
  };
  shopProfile: {
    id: string;
    shop_name: string;
    google_sheets_webhook_url?: string | null;
    pricing_markup_multiplier?: number | null;
    pricing_rounding?: PricingRounding | string | null;
  };
  draft?: {
    id?: string;
    title?: string | null;
    category?: string | null;
    description?: string | null;
    tags?: string[] | null;
    review_status?: string | null;
  } | null;
  scenes?: ListingExportVariant[] | null;
  /** Public origin of this app, from the request URL. Never from client input. */
  origin?: string;
}

/** One `NN: text` line per photo, numbered like the photo files. Blank stays `NN: `. */
export function formatAltTextCell(photos: readonly Pick<ListingGalleryPhoto, "position" | "altText">[]): string {
  return photos
    .map((p) => `${String(p.position).padStart(2, "0")}: ${p.altText.replace(/\s+/g, " ")}`)
    .join("\n");
}

/**
 * The photos with signed links, or `undefined` when signing is off or the
 * scenes are unknown. An empty list is different: it tells the script that the
 * product has no photos any more, so it clears the Drive folder.
 */
function buildSheetPhotos(
  gallery: readonly ListingGalleryPhoto[],
  scenes: BuildPayloadOptions["scenes"],
  origin: string | undefined
): SheetPhoto[] | undefined {
  if (!scenes || !origin || buildSignedStorageUrl(origin, "probe") === null) return undefined;
  return gallery.map((p) => ({
    position: p.position,
    file_name: p.fileName,
    variant_id: p.variantId,
    url: buildSignedStorageUrl(origin, p.r2Key)!,
    alt_text: p.altText,
  }));
}

export function build13ColumnPayload(options: BuildPayloadOptions): GoogleSheets13ColumnRow {
  const { product, shopProfile, draft, scenes, origin } = options;

  const rawItemNumber = product.item_number ?? 0;
  const formattedItemNum = formatItemNumber(rawItemNumber);

  // Check if at least one scene is approved or product is explicitly marked ready
  const hasApprovedScene = Boolean(scenes && scenes.some((s) => Boolean(s.approved)));
  const photosReady = Boolean(product.edited_photos_ready || hasApprovedScene);

  // Map to canonical Status: Draft, Approved, Published, Archived, Rejected
  let canonicalStatus: ListingStatusOption = "Draft";
  const rawStatus = (product.status || "").toLowerCase();
  const draftApproved = draft?.review_status === "approved";

  if (rawStatus === "published") {
    canonicalStatus = "Published";
  } else if (rawStatus === "archived") {
    canonicalStatus = "Archived";
  } else if (rawStatus === "rejected") {
    canonicalStatus = "Rejected";
  } else if (draftApproved || rawStatus === "approved") {
    canonicalStatus = "Approved";
  } else {
    canonicalStatus = "Draft";
  }

  const rawTags = draft?.tags || [];
  const tagsString = Array.isArray(rawTags) ? rawTags.join(", ") : String(rawTags);

  const nowIso = new Date().toISOString();
  const categoryStr = draft?.category || "";
  const titleStr = draft?.title || product.title || "";
  const descStr = draft?.description || product.description_text || "";
  const supplierPriceStr = product.supplier_price || "";
  const quotationPriceStr = product.quotation_price || "";
  const resolvedListingPrice = resolveListingPrice({
    quotationPrice: product.quotation_price,
    customListingPrice: product.custom_listing_price,
    markupMultiplier: shopProfile.pricing_markup_multiplier ?? null,
    rounding: normalizePricingRounding(shopProfile.pricing_rounding),
  });
  const candidateListingPrice =
    resolvedListingPrice && resolvedListingPrice.amount !== null
      ? resolvedListingPrice.formatted
      : "";
  const listingPriceStr = /^[=+\-@\t\r]/.test(candidateListingPrice)
    ? ""
    : candidateListingPrice;
  const folderSlug = product.source_key || formattedItemNum;
  const shopName = (shopProfile.shop_name || "Listings").trim();
  const gallery = listingGalleryPhotos(scenes ?? [], titleStr);
  const photos = buildSheetPhotos(gallery, scenes, origin);

  return {
    id: formattedItemNum,
    item_number: formattedItemNum,
    item_numeric: rawItemNumber,

    title: product.title || "",
    sourceTitle: product.title || "",
    scrapedTitle: product.title || "",

    link: product.source_url || "",
    source_url: product.source_url || "",
    sourceUrl: product.source_url || "",

    edited_photo_ready: photosReady,
    editedPhotoReady: photosReady,

    status: canonicalStatus,
    published: canonicalStatus === "Published",

    category: categoryStr,
    etsyCategory: categoryStr,

    etsy_title: titleStr,
    etsyTitle: titleStr,

    description: descStr,
    etsyDescription: descStr,

    tags: tagsString,
    etsyTags: tagsString,
    tags_array: rawTags,

    aliexpress_price: supplierPriceStr,
    aliexpressPrice: supplierPriceStr,
    supplier_price: supplierPriceStr,

    quotation_price: quotationPriceStr,
    quotationPrice: quotationPriceStr,

    folder_name: folderSlug,
    folderName: folderSlug,

    last_synced: nowIso,
    exported_at: nowIso,

    payload_version: 4,
    photo_folder: listingFolderName(product),
    ...(photos ? { photos } : {}),
    alt_texts: formatAltTextCell(gallery),
    listing_price: listingPriceStr,
    listingPrice: listingPriceStr,

    shop_name: shopName,
    sheet_name: shopName,
    target_sheet: shopName,
    workspace_name: shopName,
    action: "upsert",
  };
}

/**
 * The sheet is the Operator's publishing list, so only a product with an
 * approved Listing Draft that has a title may be sent. Product `status` alone
 * never counts: it stays `approved` after the draft is edited back to review.
 */
export function isSheetEligible(input: {
  approvedDraft?: { title?: string | null; review_status?: string | null } | null;
}): boolean {
  const draft = input.approvedDraft;
  if (!draft || draft.review_status !== "approved") return false;
  return (draft.title ?? "").trim().length > 0;
}

export type SheetResyncChange = "reapproved" | "price";

/**
 * Whether a change should push the product's row to the sheet again. Only a
 * row that is already in the sheet and still has approved copy is re-sent.
 * For `price`, callers pass it only when the value really changed.
 */
export function shouldResyncSheetRow(input: {
  wasSynced: boolean;
  hasApprovedDraft: boolean;
  change: SheetResyncChange;
}): boolean {
  return input.wasSynced && input.hasApprovedDraft;
}

/** `""` and whitespace mean "no price", the same as null. */
export function normalizeSheetPrice(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

export interface SheetSyncState {
  lastSyncedAt: string | null;
  quotationPrice: string | null;
  customListingPrice: string | null;
  hasApprovedDraft: boolean;
}

/** Reads what the re-sync decision needs for one product. */
export async function readSheetSyncState(
  db: Db,
  workspaceId: string,
  productId: string
): Promise<SheetSyncState> {
  const { data, error } = await db
    .from("source_products")
    .select("last_synced_at, quotation_price, custom_listing_price, approved_draft:listing_drafts(id)")
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .eq("approved_draft.review_status", "approved")
    .limit(1, { referencedTable: "approved_draft" })
    .maybeSingle();
  if (error) throw new Error(`Failed to read sheet sync state: ${error.message}`);
  if (!data) throw new NotFoundError("Product");
  const approved = (data as { approved_draft?: unknown[] | null }).approved_draft;
  return {
    lastSyncedAt: data.last_synced_at ?? null,
    quotationPrice: normalizeSheetPrice(data.quotation_price),
    customListingPrice: normalizeSheetPrice(data.custom_listing_price),
    hasApprovedDraft: Array.isArray(approved) && approved.length > 0,
  };
}

/**
 * Marks the product's sheet row as pending again. The client then re-syncs it
 * in the background; if that fails, the Sheets page still shows it as pending.
 */
export async function markSheetRowStale(db: Db, workspaceId: string, productId: string): Promise<void> {
  const { error } = await db
    .from("source_products")
    .update({ last_synced_at: null })
    .eq("workspace_id", workspaceId)
    .eq("id", productId);
  if (error) throw new Error(`Failed to mark sheet row stale: ${error.message}`);
}

export interface TestWebhookResult {
  success: boolean;
  message: string;
  status?: string;
  /** Version the deployed script reports. v3 and older report none. */
  scriptVersion?: number;
  details?: unknown;
}

export async function testWebhookConnection(
  webhookUrl: string,
  options?: { fetchFn?: typeof fetch }
): Promise<TestWebhookResult> {
  const url = (webhookUrl || "").trim();
  if (!url) {
    return {
      success: false,
      message: "Webhook URL cannot be empty.",
    };
  }

  if (!isAppsScriptWebhookUrl(url)) {
    return {
      success: false,
      message: `Not a Google Apps Script web app URL. ${APPS_SCRIPT_WEBHOOK_HINT}`,
    };
  }

  const fetchImpl = options?.fetchFn || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetchAppsScriptWebhook(url, { method: "GET", signal: controller.signal }, fetchImpl);

    clearTimeout(timer);

    // Report only a status: echoing the remote body would turn this route into
    // a way to read whatever the server can reach.
    if (res.ok) {
      let status = "online";
      let scriptVersion: number | undefined;
      try {
        const data = JSON.parse(await res.text());
        if (typeof data?.status === "string" && /^[a-z_-]{1,32}$/i.test(data.status)) status = data.status;
        const version = data?.version;
        if (Number.isInteger(version) && version >= 1 && version <= 99) scriptVersion = version;
      } catch {
        // A non-JSON reply still means the web app is up.
      }
      return {
        success: true,
        message: "Google Sheets Webhook is active and responding.",
        status,
        ...(scriptVersion !== undefined ? { scriptVersion } : {}),
      };
    }

    return {
      success: false,
      message: `Google Sheets Webhook returned HTTP ${res.status}.`,
    };
  } catch (err: any) {
    clearTimeout(timer);
    return {
      success: false,
      message: `Failed to reach Google Sheets Webhook: ${err.message || String(err)}`,
    };
  }
}

export const SHEET_NOT_APPROVED_MESSAGE =
  "Approve this listing in Studio before sending it to Google Sheets.";

export interface SyncResult {
  success: boolean;
  count: number;
  sheetName: string;
  payload: GoogleSheets13ColumnRow | GoogleSheets13ColumnRow[];
  webhookResponse?: unknown;
}

/** With photos, the script also downloads each new one into Drive, which is slow. */
const PHOTO_SYNC_TIMEOUT_MS = 120_000;
const PHOTO_SYNC_CHUNK = 5;
/** No new chunk starts after this, so the last one ends inside the route's 300 s. */
const BATCH_START_LIMIT_MS = 170_000;

/**
 * POSTs to the Apps Script webhook and returns its JSON reply (`null` if it is
 * not JSON). Apps Script answers 200 even when the script failed, so a
 * `success: false` reply is an error too: the rows must stay pending.
 */
async function postToSheetWebhook(
  webhookUrl: string,
  payload: unknown,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchAppsScriptWebhook(
      webhookUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      },
      fetchImpl
    );
    if (!res.ok) throw new Error(`Google Sheets webhook returned HTTP ${res.status}.`);

    let reply: unknown = null;
    try {
      reply = await res.json();
    } catch {
      // A non-JSON reply still means the script ran.
    }
    if ((reply as { success?: unknown } | null)?.success === false) {
      throw new Error("The Google Sheets script could not save the rows. Try again in a minute.");
    }
    return reply;
  } finally {
    clearTimeout(timer);
  }
}

export async function syncProductToGoogleSheets(
  db: SupabaseClient,
  workspaceId: string,
  productId: string,
  options?: { webhookFetch?: typeof fetch; origin?: string }
): Promise<SyncResult> {
  // 1. Fetch product with its shop profile
  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select(`
      *,
      shop_profile:shop_profiles!source_products_shop_profile_id_fkey(*)
    `)
    .eq("workspace_id", workspaceId)
    .eq("id", productId)
    .maybeSingle();

  if (prodErr || !product) {
    throw new NotFoundError("Product");
  }

  const shopProfile = product.shop_profile;
  if (!shopProfile) {
    throw new ValidationError("Product does not have an associated shop profile.");
  }

  const webhookUrl = (shopProfile.google_sheets_webhook_url || "").trim();
  if (!webhookUrl) {
    throw new ValidationError(
      `Google Sheets webhook URL is not configured for shop "${shopProfile.shop_name}". Please add the Webhook URL in Shop Profile Settings.`
    );
  }

  // 2. Only the latest approved draft may reach the sheet.
  const { data: drafts } = await db
    .from("listing_drafts")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .order("version", { ascending: false });

  const selectedDraft = drafts?.find((d) => d.review_status === "approved") ?? null;
  if (!isSheetEligible({ approvedDraft: selectedDraft })) {
    throw new ValidationError(SHEET_NOT_APPROVED_MESSAGE);
  }

  // 3. Fetch scene variants
  const { data: scenes, error: scenesErr } = await db
    .from("scene_variants")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId);

  if (scenesErr) throw new Error(`Failed to load photos for the sheet: ${scenesErr.message}`);

  // 4. Build the row payload
  const payloadRow = build13ColumnPayload({
    product,
    shopProfile,
    draft: selectedDraft,
    scenes,
    origin: options?.origin,
  });

  const exportPayload = {
    ...payloadRow,
    items: [payloadRow],
  };

  // 5. Post to Google Sheets webhook
  let webhookResponseData: unknown;
  try {
    webhookResponseData = await postToSheetWebhook(
      webhookUrl,
      exportPayload,
      payloadRow.photos ? PHOTO_SYNC_TIMEOUT_MS : 20_000,
      options?.webhookFetch || fetch
    );
  } catch (err: any) {
    throw new ValidationError(`Failed to post to Google Sheets webhook: ${err.message}`);
  }

  // 6. Update last_synced_at on product
  const nowIso = new Date().toISOString();
  await db
    .from("source_products")
    .update({
      last_synced_at: nowIso,
      edited_photos_ready: payloadRow.edited_photo_ready,
    })
    .eq("workspace_id", workspaceId)
    .eq("id", productId);

  return {
    success: true,
    count: 1,
    sheetName: shopProfile.shop_name,
    payload: payloadRow,
    webhookResponse: webhookResponseData,
  };
}

export interface BatchSyncResult {
  /** False when the batch stopped early; `syncedIds` are still in the sheet. */
  success: boolean;
  error?: string;
  count: number;
  syncedIds: string[];
  skipped: Array<{ id: string; reason: "not_approved" }>;
}

export async function syncBatchToGoogleSheets(
  db: Db,
  workspaceId: string,
  options: {
    shopProfileId?: string;
    productIds?: string[];
    webhookFetch?: typeof fetch;
    origin?: string;
  }
): Promise<BatchSyncResult> {
  const startedAt = Date.now();
  // One query: each product comes with its shop profile, its latest approved
  // draft and its scenes, read per product so the 1,000-row cap applies only
  // to the product list.
  const products = await loadSheetsProducts(db, workspaceId, {
    shopProfileId: options.shopProfileId,
    productIds: options.productIds,
  });

  // Only approved listings go to the sheet; the rest are reported, never sent.
  const skipped: BatchSyncResult["skipped"] = [];
  const eligible = products.filter((prod) => {
    if (prod.sheetEligible) return true;
    skipped.push({ id: prod.id, reason: "not_approved" });
    return false;
  });
  if (eligible.length === 0) {
    return { success: true, count: 0, syncedIds: [], skipped };
  }

  // Group by shop profile
  const productsByShop = new Map<string, typeof eligible>();
  for (const prod of eligible) {
    const shopId = prod.shop_profile_id;
    if (!productsByShop.has(shopId)) {
      productsByShop.set(shopId, []);
    }
    productsByShop.get(shopId)!.push(prod);
  }

  const syncedIds: string[] = [];
  // Rows already in the sheet stay marked as synced; the rest stay pending.
  const stopped = (reason: string): BatchSyncResult => ({
    success: false,
    error: `${reason} Sent ${syncedIds.length} of ${eligible.length}. Sync again to send the rest.`,
    count: syncedIds.length,
    syncedIds,
    skipped,
  });

  for (const [shopId, prods] of productsByShop.entries()) {
    const shopProfile = prods[0].shop_profile;
    const webhookUrl = (shopProfile?.google_sheets_webhook_url || "").trim();
    if (!webhookUrl) {
      throw new ValidationError(
        `Google Sheets webhook URL is not configured for shop "${shopProfile?.shop_name || shopId}".`
      );
    }

    const payloadRows = prods.map((prod) =>
      build13ColumnPayload({
        product: prod,
        shopProfile,
        draft: prod.approvedDraft,
        scenes: prod.scenes,
        origin: options.origin,
      })
    );
    const withPhotos = payloadRows.some((row) => row.photos);
    const chunkSize = withPhotos ? PHOTO_SYNC_CHUNK : payloadRows.length;

    for (let start = 0; start < payloadRows.length; start += chunkSize) {
      if (syncedIds.length > 0 && Date.now() - startedAt > BATCH_START_LIMIT_MS) {
        return stopped("This batch is taking a while.");
      }

      const items = payloadRows.slice(start, start + chunkSize);
      try {
        await postToSheetWebhook(
          webhookUrl,
          { items, count: items.length, shop_name: shopProfile.shop_name },
          withPhotos ? PHOTO_SYNC_TIMEOUT_MS : 30_000,
          options.webhookFetch || fetch
        );
      } catch (err: any) {
        const message = `Failed to post batch to Google Sheets webhook for ${shopProfile.shop_name}: ${err.message}`;
        if (syncedIds.length === 0) throw new ValidationError(message);
        return stopped(message);
      }

      // Mark each chunk as it lands, so a later failure cannot undo it.
      const sentIds = prods.slice(start, start + chunkSize).map((p) => p.id);
      syncedIds.push(...sentIds);
      await db
        .from("source_products")
        .update({ last_synced_at: new Date().toISOString() })
        .eq("workspace_id", workspaceId)
        .in("id", sentIds);
    }
  }

  return {
    success: true,
    count: syncedIds.length,
    syncedIds,
    skipped,
  };
}
