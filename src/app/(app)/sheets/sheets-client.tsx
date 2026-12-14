"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  RotateCcw,
  ExternalLink,
  Download,
  Copy,
  CheckCheck,
  X,
  Code2,
  Sheet as SheetIcon,
  Archive,
  Sparkles,
} from "lucide-react";
import type { ShopProfile } from "@/services/shop-profile-service";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import { LISTING_EXPORT_MAX_ROWS, listingExportToast } from "@/lib/export/listing-export";
import { updateShopWebhookAction } from "../actions";

interface SheetsDraft {
  id: string;
  version: number;
  title: string;
  category: string;
  description: string;
  tags: string[];
  review_status: string;
}

/** The draft shown in the table: approved copy first, else the latest. */
function draftOf(p: EnrichedProductRow): SheetsDraft | null {
  return p.approvedDraft ?? p.latestDraft ?? null;
}

type RowStatus = "Published" | "Approved" | "Needs approval";

function rowStatus(p: EnrichedProductRow): RowStatus {
  if (p.status === "published") return "Published";
  return p.sheetEligible ? "Approved" : "Needs approval";
}

export interface EnrichedProductRow {
  id: string;
  item_number: number;
  title: string;
  source_key: string;
  source_url: string;
  supplier_price: string | null;
  quotation_price: string | null;
  description_text: string;
  status: "draft" | "approved" | "published" | "archived" | "rejected";
  edited_photos_ready: boolean;
  last_synced_at: string | null;
  shop_profile_id: string;
  shop_profile?: {
    id: string;
    shop_name: string;
    google_sheets_webhook_url: string;
  };
  /** Latest approved Listing Draft: the only copy a sync sends. */
  approvedDraft?: SheetsDraft | null;
  /** Latest Listing Draft of any status: shown in the table only. */
  latestDraft?: SheetsDraft | null;
  /** An approved draft with a title exists, so the row may go to the sheet. */
  sheetEligible: boolean;
  scenes?: Array<{
    id: string;
    approved: boolean;
    preset_key?: string;
    format?: string;
  }>;
  approvedScenesCount?: number;
}

export interface SheetsClientViewProps {
  workspaceId: string;
  shopProfiles: ShopProfile[];
  initialActiveShopId: string;
  products: EnrichedProductRow[];
  scriptTemplate: string;
}

export function SheetsClientView({
  workspaceId,
  shopProfiles,
  initialActiveShopId,
  products,
  scriptTemplate,
}: SheetsClientViewProps) {
  const router = useRouter();
  const activeShop = shopProfiles.find((s) => s.id === initialActiveShopId) || shopProfiles[0];
  const [webhookUrlInput, setWebhookUrlInput] = useState<string>(
    () => activeShop?.google_sheets_webhook_url || ""
  );
  const [isEditingWebhook, setIsEditingWebhook] = useState(false);
  const [showAllColumns, setShowAllColumns] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  // Version the deployed script reported in the last connection test; null = not tested.
  const [scriptVersion, setScriptVersion] = useState<number | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [downloadingBatch, setDownloadingBatch] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setWebhookUrlInput(activeShop?.google_sheets_webhook_url || "");
    setIsEditingWebhook(false);
    setScriptVersion(null);
  }, [activeShop?.id, activeShop?.google_sheets_webhook_url]);

  const isWebhookConfigured = Boolean(activeShop?.google_sheets_webhook_url?.trim());

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Filter products by selected shop
  const shopProducts = products.filter(
    (p) => p.shop_profile_id === activeShop.id
  );

  // Only approved listings may go to the sheet; "pending" means approved and
  // not yet in the sheet (or marked stale by a re-approve or price change).
  const approvedProducts = shopProducts.filter((p) => p.sheetEligible);
  const pendingRows = approvedProducts.filter((p) => !p.last_synced_at);

  const totalCleanImages = shopProducts.reduce(
    (sum, p) => sum + (p.approvedScenesCount || 0),
    0
  );

  const approxMb = ((totalCleanImages * 0.95) || 0.1).toFixed(1);

  // Copy code handler
  const handleCopyScript = () => {
    navigator.clipboard.writeText(scriptTemplate);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2500);
    showToast("Google Apps Script v4 template copied to clipboard!");
  };

  // Save webhook URL handler
  const handleSaveWebhook = () => {
    startTransition(async () => {
      const res = await updateShopWebhookAction(activeShop.id, webhookUrlInput);
      if (res.saved) {
        setIsEditingWebhook(false);
        showToast("Webhook URL saved successfully!");
      } else {
        showToast(`Failed to save: ${res.error || "Unknown error"}`);
      }
    });
  };

  // Test webhook handler
  const handleTestWebhook = async () => {
    const urlToTest = webhookUrlInput.trim();
    if (!urlToTest) {
      showToast("Please enter a Google Apps Script webhook URL first.");
      return;
    }

    setTestingWebhook(true);
    setScriptVersion(null);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/export/sheets/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ webhookUrl: urlToTest }),
      });
      const data = await res.json();
      if (data.ok) {
        // Scripts before v4 do not report a version.
        const version = typeof data.scriptVersion === "number" ? data.scriptVersion : 3;
        setScriptVersion(version);
        showToast(`Webhook connected! Script v${version}.`);
      } else {
        showToast(`Connection test failed: ${data.message || data.error || "Unknown error"}`);
      }
    } catch (err: any) {
      showToast(`Connection error: ${err.message}`);
    } finally {
      setTestingWebhook(false);
    }
  };

  // Sync single product
  const handleSyncSingle = async (productId: string) => {
    setSyncingId(productId);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/export/sheets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast(`Synced item to Google Sheets tab "${data.sheetName || activeShop.shop_name}"!`);
        router.refresh();
      } else {
        showToast(`Sync failed: ${data.error || "Unknown error"}`);
      }
    } catch (err: any) {
      showToast(`Sync error: ${err.message}`);
    } finally {
      setSyncingId(null);
    }
  };

  // Sync batch
  const handleSyncPending = async () => {
    if (!activeShop.google_sheets_webhook_url && !webhookUrlInput) {
      showToast("Please configure the Webhook URL for this shop first.");
      return;
    }

    setSyncingAll(true);
    try {
      const idsToSync = pendingRows.length > 0
        ? pendingRows.map((p) => p.id)
        : approvedProducts.map((p) => p.id);
      if (idsToSync.length === 0) {
        showToast("No approved listings to sync. Approve a listing in Studio first.");
        return;
      }

      const res = await fetch(`/api/workspaces/${workspaceId}/export/sheets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopProfileId: activeShop.id,
          productIds: idsToSync,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        const skipped = Array.isArray(data.skipped) ? data.skipped.length : 0;
        showToast(
          skipped > 0
            ? `Synced ${data.count} · ${skipped} not approved`
            : `Synced ${data.count} to Google Sheets`
        );
        router.refresh();
      } else {
        showToast(`Batch sync failed: ${data.error || "Unknown error"}`);
        if (data.count > 0) router.refresh();
      }
    } catch (err: any) {
      showToast(`Batch sync error: ${err.message}`);
    } finally {
      setSyncingAll(false);
    }
  };

  // Listing Export for one row (browser-built ZIP: listing.xlsx + images/)
  const handleDownloadSinglePack = async (productId: string) => {
    if (exportingId || downloadingBatch) return;
    setExportingId(productId);
    try {
      const { runListingExport } = await import("@/lib/export/listing-export-client");
      const result = await runListingExport({ workspaceId, productIds: [productId], mode: "single" });
      showToast(listingExportToast(result, "single").title);
    } catch (err: any) {
      showToast(`Export failed: ${err?.message || "Unknown error"}`);
    } finally {
      setExportingId(null);
    }
  };

  // Listing Export of the shop's approved listings, first 50 by item number
  const batchExportProducts = [...approvedProducts]
    .sort((a, b) => a.item_number - b.item_number)
    .slice(0, LISTING_EXPORT_MAX_ROWS);
  const handleDownloadBatchPack = async () => {
    if (batchExportProducts.length === 0) {
      showToast("No approved listings to export. Approve a listing in Studio first.");
      return;
    }
    if (exportingId || downloadingBatch) return;

    setDownloadingBatch(true);
    setBatchProgress(null);
    try {
      const { runListingExport } = await import("@/lib/export/listing-export-client");
      const result = await runListingExport({
        workspaceId,
        productIds: batchExportProducts.map((p) => p.id),
        mode: "batch",
        shopName: activeShop.shop_name,
        onProgress: ({ done, total }) =>
          setBatchProgress(total > 0 ? `Adding photo ${Math.min(done + 1, total)} of ${total}` : null),
      });
      const toast = listingExportToast(result, "batch");
      const rest = approvedProducts.length - batchExportProducts.length;
      showToast(
        rest > 0
          ? `${toast.title}. ${rest} more approved: select them in Catalog to export the rest.`
          : toast.title
      );
    } catch (err: any) {
      showToast(`Export failed: ${err?.message || "Unknown error"}`);
    } finally {
      setDownloadingBatch(false);
      setBatchProgress(null);
    }
  };

  const scriptVersionNote =
    scriptVersion === null ? null : (
      <p role="status" className="text-xs text-ink">
        {scriptVersion >= 4 ? (
          <span className="font-bold">Script v{scriptVersion}</span>
        ) : (
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="text-left font-bold text-accent-text underline underline-offset-2 focus-ring cursor-pointer"
          >
            Script v{scriptVersion} – update to save photos to Google Drive
          </button>
        )}
      </p>
    );

  return (
    <div className="flex flex-col gap-6 max-w-7xl mx-auto w-full">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-control border-2 border-line bg-card px-4 py-3 text-xs font-bold text-ink shadow-hard-md animate-in slide-in-from-bottom">
          <Sparkles size={16} className="text-accent" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header Banner */}
      <div className="flex flex-wrap justify-between items-end gap-4 border-b-2 border-line pb-5">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            Sheets &amp; Export
          </h1>
          <p className="text-sm text-muted">
            Approved listings go to the Google Sheet tab of their shop. Assets download as clean ZIPs.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSyncPending}
          disabled={syncingAll || approvedProducts.length === 0}
          title={approvedProducts.length === 0 ? "Approve a listing in Studio first" : undefined}
          className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap h-11 px-5 bg-accent text-accent-on font-display text-sm font-bold rounded-control border-2 border-line shadow-hard-md hover:opacity-90 disabled:opacity-50 transition-all cursor-pointer"
        >
          <RotateCcw size={16} className={syncingAll ? "animate-spin" : ""} />
          {syncingAll
            ? "Syncing..."
            : pendingRows.length > 0 || approvedProducts.length === 0
            ? `Sync ${pendingRows.length} approved ${pendingRows.length === 1 ? "row" : "rows"}`
            : `Re-sync all ${approvedProducts.length} approved ${approvedProducts.length === 1 ? "row" : "rows"}`}
        </button>
      </div>

      {/* Top Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Card 1: Apps Script Setup Wizard or Compact Connected Bar */}
        <section
          aria-label="Connect sheet wizard"
          className="rounded-card border-2 border-line bg-card p-5 shadow-hard-sm flex flex-col gap-3.5"
        >
          {isWebhookConfigured && !isEditingWebhook ? (
            <div className="flex flex-1 flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 shrink-0 rounded-full bg-live" />
                  <h2 className="font-display text-lg font-bold text-ink truncate">
                    Connected to {activeShop.shop_name}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditingWebhook(true)}
                  className="h-8 shrink-0 px-3 rounded-control border-2 border-line bg-bg-2 hover:bg-card font-display text-xs font-bold text-ink cursor-pointer"
                >
                  Edit
                </button>
              </div>
              <p className="text-xs text-muted truncate font-mono">
                {activeShop.google_sheets_webhook_url}
              </p>
              {scriptVersionNote}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line/30">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(true)}
                  className="h-7 shrink-0 whitespace-nowrap px-2.5 rounded border border-line bg-bg-2 hover:bg-card font-display text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Code2 size={12} /> View Apps Script
                </button>
                <button
                  type="button"
                  onClick={handleTestWebhook}
                  disabled={testingWebhook}
                  className="h-7 shrink-0 whitespace-nowrap px-3 bg-card text-ink font-display text-xs font-bold rounded-control border border-line hover:bg-bg-2 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer shadow-hard-xs"
                >
                  <RotateCcw size={12} className={testingWebhook ? "animate-spin" : ""} />
                  {testingWebhook ? "Testing..." : "Test connection"}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-ink truncate">
                  Connect {activeShop.shop_name} sheet
                </h2>
                {isWebhookConfigured ? (
                  <button
                    type="button"
                    onClick={() => setIsEditingWebhook(false)}
                    className="h-7 shrink-0 px-2.5 rounded border border-line bg-bg-2 hover:bg-card font-display text-[11px] font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                ) : (
                  <span className="shrink-0 whitespace-nowrap font-mono text-xs font-bold text-muted">
                    STEP 3 OF 4
                  </span>
                )}
              </div>

              <ol className="flex flex-col gap-2.5 text-xs">
                {/* Step 1 */}
                <li className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 shrink-0 rounded-full border border-line bg-ok-bg text-ok-fg flex items-center justify-center font-mono text-[10px] font-bold">
                      ✓
                    </span>
                    <span className="font-medium text-ink">1. Copy Apps Script v4 template</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(true)}
                    className="h-6 shrink-0 whitespace-nowrap px-2 rounded border border-line bg-bg-2 hover:bg-card font-display text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Code2 size={12} /> View Code
                  </button>
                </li>

                {/* Step 2 */}
                <li className="flex items-center gap-2">
                  <span className="w-5 h-5 shrink-0 rounded-full border border-line bg-ok-bg text-ok-fg flex items-center justify-center font-mono text-[10px] font-bold">
                    ✓
                  </span>
                  <span className="font-medium text-ink">2. Deploy as Web App (anyone with link)</span>
                </li>

                {/* Step 3 */}
                <li className="flex items-center gap-2 font-bold text-ink">
                  <span className="w-5 h-5 shrink-0 rounded-full border border-line bg-accent text-accent-on flex items-center justify-center font-mono text-[10px] font-bold">
                    3
                  </span>
                  <span>3. Paste Google Web App URL</span>
                </li>
              </ol>

              {/* Webhook Input Bar */}
              <div className="flex gap-2 mt-auto">
                <input
                  type="url"
                  aria-label="Web app URL"
                  value={webhookUrlInput}
                  onChange={(e) => setWebhookUrlInput(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="flex-1 min-w-0 h-10 px-3 rounded-control border-2 border-line bg-bg text-ink font-mono text-xs focus-ring focus:border-accent"
                />
                <button
                  type="button"
                  onClick={handleSaveWebhook}
                  disabled={isPending}
                  className="h-10 px-4 bg-ink text-bg font-display text-xs font-bold rounded-control border-2 border-line hover:opacity-90 disabled:opacity-50 transition-all cursor-pointer"
                >
                  {isPending ? "Saving..." : "Save"}
                </button>
              </div>

              {scriptVersionNote}

              {/* Step 4 Test Connection Button */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line/30">
                <span className="font-mono text-[11px] text-muted">
                  Step 4: Verify live connection
                </span>
                <button
                  type="button"
                  onClick={handleTestWebhook}
                  disabled={testingWebhook}
                  className="h-7 shrink-0 whitespace-nowrap px-3 bg-card text-ink font-display text-xs font-bold rounded-control border border-line hover:bg-bg-2 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer shadow-hard-xs"
                >
                  <RotateCcw size={12} className={testingWebhook ? "animate-spin" : ""} />
                  {testingWebhook ? "Testing..." : "Test connection"}
                </button>
              </div>
            </>
          )}
        </section>

        {/* Card 3: Batch ZIP Export */}
        <section
          aria-label="Batch ZIP export"
          className="rounded-card border-2 border-line bg-card p-5 shadow-hard-sm flex flex-col gap-3.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-ink">
              Batch ZIP export
            </h2>
            <Archive size={18} className="text-muted" />
          </div>

          <p className="text-xs text-muted leading-relaxed">
            One ZIP built in your browser: listing.xlsx with a row per approved listing (title, description, tags, price, category, alt text, photo links), plus images/ with one folder per listing, photos in Gallery Order (0 EXIF / 0 C2PA). Up to {LISTING_EXPORT_MAX_ROWS} listings per export.
          </p>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-control border-2 border-line bg-bg-2 flex flex-col gap-1">
              <span className="font-display text-2xl font-bold text-ink">
                {approvedProducts.length}
              </span>
              <span className="text-[11px] text-muted">approved listings</span>
            </div>
            <div className="p-3 rounded-control border-2 border-line bg-bg-2 flex flex-col gap-1">
              <span className="font-display text-2xl font-bold text-ink">
                {totalCleanImages}
              </span>
              <span className="text-[11px] text-muted">clean images · ~{approxMb} MB</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleDownloadBatchPack()}
            disabled={downloadingBatch || exportingId !== null || batchExportProducts.length === 0}
            aria-busy={downloadingBatch}
            className="mt-auto inline-flex items-center justify-center gap-2 h-11 bg-card text-ink font-display text-sm font-bold rounded-control border-2 border-line shadow-hard-xs hover:bg-bg-2 disabled:opacity-50 transition-all cursor-pointer"
          >
            <Download size={16} />
            {downloadingBatch
              ? batchProgress ?? "Preparing export..."
              : `Export ${batchExportProducts.length} approved ${batchExportProducts.length === 1 ? "listing" : "listings"}`}
          </button>
        </section>
      </div>

      {/* 13-Column Sheet Preview Section */}
      <section
        aria-label="Sheet preview"
        className="rounded-card border-2 border-line bg-card shadow-hard-sm overflow-hidden flex flex-col"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b-2 border-line bg-bg-2">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-lg font-bold text-ink">
              Sheet preview
            </h2>
            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded border border-line bg-card text-muted">
              TAB: {activeShop.shop_name} · {showAllColumns ? "13 COLUMNS" : "6 COLUMNS"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold text-ok-fg whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-live" />
              {pendingRows.length === 0 ? "All rows up to date" : `${pendingRows.length} pending sync`}
            </span>
            <button
              type="button"
              onClick={() => setShowAllColumns((v) => !v)}
              className="hidden 2xl:inline-flex shrink-0 whitespace-nowrap items-center h-8 px-2.5 rounded-control border-2 border-line bg-card text-xs font-bold text-ink hover:bg-bg-2 shadow-hard-xs cursor-pointer"
            >
              {showAllColumns ? "Show 6 essential columns" : "Show all 13 sheet columns"}
            </button>
            <a
              href="https://docs.google.com/spreadsheets"
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 h-8 px-2.5 rounded-control border-2 border-line bg-card text-xs font-bold text-ink hover:bg-bg-2 shadow-hard-xs"
            >
              Open Google Sheets <ExternalLink size={12} />
            </a>
          </div>
        </div>

        {/* Compact Card View (< 2xl, avoids 1550px horizontal scroll) */}
        <div className="divide-y divide-hair 2xl:hidden">
          {shopProducts.length === 0 ? (
            <div className="p-8 text-center text-muted font-display text-sm">
              No products in this shop profile yet. Import products from Catalog &amp; Ingest to start.
            </div>
          ) : (
            shopProducts.map((p, idx) => {
              const itemNumFormatted = formatItemNumber(p.item_number);
              const isSyncingThis = syncingId === p.id;
              const photosReady = Boolean(
                p.edited_photos_ready || (p.approvedScenesCount || 0) > 0
              );
              const statusLabel = rowStatus(p);

              return (
                <div
                  key={p.id}
                  className={`flex flex-col gap-3 p-3.5 sm:p-4 ${
                    idx % 2 === 0 ? "bg-card" : "bg-bg/40"
                  }`}
                >
                  {/* Top Row: ID + Title + Status + Actions */}
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/studio/${p.id}`}
                          className="font-mono text-xs font-bold text-accent hover:underline"
                          title="Open in Studio"
                        >
                          {itemNumFormatted}
                        </Link>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold font-mono ${
                            statusLabel === "Published"
                              ? "bg-ok-bg text-ok-fg border-line"
                              : statusLabel === "Approved"
                              ? "bg-info-bg text-info-fg border-line"
                              : "bg-warn-bg text-warn-fg border-line"
                          }`}
                        >
                          {statusLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded border border-hair bg-bg-2 px-1.5 py-0.5 font-mono text-[10px] text-ink">
                          {photosReady ? "Photos Ready" : "Photos Pending"}
                        </span>
                      </div>
                      <span className="line-clamp-2 text-sm font-semibold text-ink">
                        {draftOf(p)?.title || p.title}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSyncSingle(p.id)}
                        disabled={isSyncingThis || !p.sheetEligible}
                        className="h-8 px-2.5 bg-card text-ink rounded border border-line font-display text-xs font-bold hover:bg-bg-2 shadow-hard-xs disabled:opacity-50 cursor-pointer inline-flex items-center gap-1"
                        title={p.sheetEligible ? "Sync this row to Google Sheets" : "Needs approval: approve this listing in Studio first"}
                      >
                        <SheetIcon size={13} />
                        {isSyncingThis ? "Syncing..." : "Sync"}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDownloadSinglePack(p.id)}
                        disabled={exportingId !== null || downloadingBatch}
                        className="h-8 px-2.5 bg-card text-ink rounded border border-line font-display text-xs font-bold hover:bg-bg-2 shadow-hard-xs disabled:opacity-50 cursor-pointer inline-flex items-center gap-1"
                        title="Download listing.xlsx and photos (.zip)"
                      >
                        <Download size={13} />
                        {exportingId === p.id ? "Exporting..." : "ZIP"}
                      </button>
                    </div>
                  </div>

                  {/* Metadata Grid */}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3 lg:grid-cols-5">
                    <div className="min-w-0">
                      <span className="block font-mono text-[10px] text-muted">CATEGORY</span>
                      <span className="block truncate text-ink" title={draftOf(p)?.category || ""}>
                        {draftOf(p)?.category || "—"}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block font-mono text-[10px] text-muted">SUPPLIER / QUOTE</span>
                      <span className="block font-mono text-ink">
                        {p.supplier_price ? `$${p.supplier_price.replace(/^\$/, "")}` : "—"} /{" "}
                        <strong className="font-bold">
                          {p.quotation_price ? `$${p.quotation_price.replace(/^\$/, "")}` : "—"}
                        </strong>
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block font-mono text-[10px] text-muted">FOLDER / SLUG</span>
                      <span className="block truncate font-mono text-[11px] text-muted">
                        {p.source_key || itemNumFormatted}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block font-mono text-[10px] text-muted">LAST SYNCED</span>
                      <span className="block font-mono text-[11px] text-muted">
                        {p.last_synced_at ? (
                          new Date(p.last_synced_at).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        ) : (
                          p.sheetEligible ? (
                          <span className="text-accent-text font-bold">Pending</span>
                        ) : (
                          <span className="text-muted">Not sent</span>
                        )
                        )}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block font-mono text-[10px] text-muted">SOURCE</span>
                      {p.source_url ? (
                        <a
                          href={p.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-accent hover:underline inline-flex items-center gap-1 font-mono text-[11px]"
                        >
                          aliexpress… <ExternalLink size={10} />
                        </a>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Scrollable Sheet Table (2xl+) */}
        <div className="hidden 2xl:block overflow-x-auto">
          <table className={`border-collapse w-full text-xs ${showAllColumns ? "min-w-[1550px]" : ""}`}>
            <thead>
              <tr className="bg-bg-2 border-b-2 border-line font-mono text-[11px] text-muted text-left">
                <th className="p-2.5 border-r border-hair font-bold">
                  {showAllColumns ? <><span className="text-accent font-bold">A</span> ID</> : "#ID"}
                </th>
                <th className="p-2.5 border-r border-hair font-bold">
                  {showAllColumns ? <><span className="text-accent font-bold">B</span> Title</> : "Title"}
                </th>
                {showAllColumns && (
                  <th className="p-2.5 border-r border-hair font-bold">
                    <span className="text-accent font-bold">C</span> Link
                  </th>
                )}
                <th className="p-2.5 border-r border-hair font-bold text-center">
                  {showAllColumns ? <><span className="text-accent font-bold">D</span> Photos Ready</> : "Photos"}
                </th>
                <th className="p-2.5 border-r border-hair font-bold text-center">
                  {showAllColumns ? <><span className="text-accent font-bold">E</span> Status</> : "Status"}
                </th>
                {showAllColumns && (
                  <>
                    <th className="p-2.5 border-r border-hair font-bold">
                      <span className="text-accent font-bold">F</span> Category
                    </th>
                    <th className="p-2.5 border-r border-hair font-bold">
                      <span className="text-accent font-bold">G</span> Etsy Title
                    </th>
                    <th className="p-2.5 border-r border-hair font-bold">
                      <span className="text-accent font-bold">H</span> Description
                    </th>
                    <th className="p-2.5 border-r border-hair font-bold">
                      <span className="text-accent font-bold">I</span> Tags (13)
                    </th>
                    <th className="p-2.5 border-r border-hair font-bold text-right">
                      <span className="text-accent font-bold">J</span> Supplier $
                    </th>
                  </>
                )}
                <th className="p-2.5 border-r border-hair font-bold text-right">
                  {showAllColumns ? <><span className="text-accent font-bold">K</span> Quotation $</> : "Quote $"}
                </th>
                {showAllColumns && (
                  <th className="p-2.5 border-r border-hair font-bold">
                    <span className="text-accent font-bold">L</span> Folder/Slug
                  </th>
                )}
                <th className="p-2.5 border-r border-hair font-bold">
                  {showAllColumns ? <><span className="text-accent font-bold">M</span> Last Synced</> : "Last Synced"}
                </th>
                <th className="p-2.5 font-bold text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {shopProducts.length === 0 ? (
                <tr>
                  <td colSpan={showAllColumns ? 14 : 7} className="p-8 text-center text-muted font-display text-sm">
                    No products in this shop profile yet. Import products from Catalog &amp; Ingest to start.
                  </td>
                </tr>
              ) : (
                shopProducts.map((p, idx) => {
                  const itemNumFormatted = formatItemNumber(p.item_number);
                  const isSyncingThis = syncingId === p.id;
                  const photosReady = Boolean(
                    p.edited_photos_ready || (p.approvedScenesCount || 0) > 0
                  );
                  const statusLabel = rowStatus(p);

                  return (
                    <tr
                      key={p.id}
                      className={`border-b border-hair hover:bg-bg-2/50 transition-colors ${
                        idx % 2 === 0 ? "bg-card" : "bg-bg/40"
                      }`}
                    >
                      {/* A. ID */}
                      <td className="p-2.5 border-r border-hair font-mono font-bold text-ink whitespace-nowrap">
                        <Link
                          href={`/studio/${p.id}`}
                          className="hover:underline text-accent"
                          title="Open in Studio"
                        >
                          {itemNumFormatted}
                        </Link>
                      </td>

                      {/* B. Title */}
                      <td className="p-2.5 border-r border-hair max-w-[240px] truncate" title={draftOf(p)?.title || p.title}>
                        {showAllColumns ? p.title : (draftOf(p)?.title || p.title)}
                      </td>

                      {/* C. Link */}
                      {showAllColumns && (
                        <td className="p-2.5 border-r border-hair font-mono text-[11px] whitespace-nowrap">
                          {p.source_url ? (
                            <a
                              href={p.source_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-accent hover:underline inline-flex items-center gap-1"
                            >
                              aliexpress… <ExternalLink size={10} />
                            </a>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      )}

                      {/* D. Photos Ready */}
                      <td className="p-2.5 border-r border-hair text-center">
                        <input
                          type="checkbox"
                          checked={photosReady}
                          readOnly
                          className="w-4 h-4 accent-accent rounded cursor-default"
                        />
                      </td>

                      {/* E. Status */}
                      <td className="p-2.5 border-r border-hair text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold font-mono ${
                            statusLabel === "Published"
                              ? "bg-ok-bg text-ok-fg border-line"
                              : statusLabel === "Approved"
                              ? "bg-info-bg text-info-fg border-line"
                              : "bg-warn-bg text-warn-fg border-line"
                          }`}
                        >
                          {statusLabel}
                        </span>
                      </td>

                      {showAllColumns && (
                        <>
                          {/* F. Category */}
                          <td className="p-2.5 border-r border-hair max-w-[160px] truncate text-muted" title={draftOf(p)?.category || ""}>
                            {draftOf(p)?.category || "—"}
                          </td>

                          {/* G. Etsy Title */}
                          <td className="p-2.5 border-r border-hair max-w-[220px] truncate" title={draftOf(p)?.title || p.title}>
                            {draftOf(p)?.title || p.title}
                          </td>

                          {/* H. Description */}
                          <td className="p-2.5 border-r border-hair max-w-[180px] truncate text-muted" title={draftOf(p)?.description || p.description_text}>
                            {draftOf(p)?.description || p.description_text || "—"}
                          </td>

                          {/* I. Tags */}
                          <td className="p-2.5 border-r border-hair max-w-[180px] truncate text-muted" title={(draftOf(p)?.tags || []).join(", ")}>
                            {(draftOf(p)?.tags || []).join(", ") || "—"}
                          </td>

                          {/* J. Supplier $ */}
                          <td className="p-2.5 border-r border-hair font-mono text-right whitespace-nowrap">
                            {p.supplier_price ? `$${p.supplier_price.replace(/^\$/, "")}` : "—"}
                          </td>
                        </>
                      )}

                      {/* K. Quotation $ */}
                      <td className="p-2.5 border-r border-hair font-mono font-bold text-right text-ink whitespace-nowrap">
                        {p.quotation_price ? `$${p.quotation_price.replace(/^\$/, "")}` : "—"}
                      </td>

                      {/* L. Folder Name */}
                      {showAllColumns && (
                        <td className="p-2.5 border-r border-hair font-mono text-muted text-[11px] max-w-[130px] truncate">
                          {p.source_key || itemNumFormatted}
                        </td>
                      )}

                      {/* M. Last Synced */}
                      <td className="p-2.5 border-r border-hair font-mono text-[11px] whitespace-nowrap text-muted">
                        {p.last_synced_at ? (
                          new Date(p.last_synced_at).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        ) : (
                          p.sheetEligible ? (
                          <span className="text-accent-text font-bold">Pending</span>
                        ) : (
                          <span className="text-muted">Not sent</span>
                        )
                        )}
                      </td>

                      {/* Actions */}
                      <td className="p-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSyncSingle(p.id)}
                            disabled={isSyncingThis || !p.sheetEligible}
                            className="h-7 px-2 bg-card text-ink rounded border border-line font-display text-[11px] font-bold hover:bg-bg-2 shadow-hard-xs disabled:opacity-50 cursor-pointer inline-flex items-center gap-1"
                            title={p.sheetEligible ? "Sync this row to Google Sheets" : "Needs approval: approve this listing in Studio first"}
                          >
                            <SheetIcon size={12} />
                            {isSyncingThis ? "Syncing..." : "Sync"}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDownloadSinglePack(p.id)}
                            disabled={exportingId !== null || downloadingBatch}
                            className="h-7 px-2 bg-card text-ink rounded border border-line font-display text-[11px] font-bold hover:bg-bg-2 shadow-hard-xs disabled:opacity-50 cursor-pointer inline-flex items-center gap-1"
                            title="Download listing.xlsx and photos (.zip)"
                          >
                            <Download size={12} />
                            {exportingId === p.id ? "Exporting..." : "ZIP"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Google Apps Script v4 Template Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="relative w-full max-w-4xl max-h-[85vh] bg-card rounded-card border-2 border-line shadow-hard-lg flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between p-4 border-b-2 border-line bg-bg-2">
              <div className="flex items-center gap-2">
                <Code2 size={20} className="text-accent" />
                <h3 className="font-display text-base font-bold text-ink">
                  Google Apps Script v4 — Webhook Template
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyScript}
                  className="h-8 px-3 rounded-control border-2 border-line bg-accent text-accent-on font-display text-xs font-bold inline-flex items-center gap-1.5 shadow-hard-xs hover:opacity-90 cursor-pointer"
                >
                  {copiedCode ? <CheckCheck size={14} /> : <Copy size={14} />}
                  {copiedCode ? "Copied!" : "Copy Code"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="w-8 h-8 rounded-control border-2 border-line bg-card flex items-center justify-center hover:bg-bg-2 cursor-pointer"
                  title="Close modal"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Modal Instructions */}
            <div className="max-h-[40vh] shrink-0 overflow-y-auto p-4 bg-bg border-b border-line text-xs text-muted flex flex-col gap-1">
              <p className="font-semibold text-ink">First-time setup:</p>
              <ol className="list-decimal list-inside space-y-0.5">
                <li>In your Google Sheet, go to <strong>Extensions &gt; Apps Script</strong>.</li>
                <li>Paste this entire script, replacing everything in <code>Code.gs</code>, then click <strong>Save</strong> (Ctrl+S).</li>
                <li>In the function list at the top, pick <strong><code>authorizeDrive</code></strong> and click <strong>Run</strong>. Allow access to Google Drive when Google asks.</li>
                <li>Click <strong>Deploy &gt; New deployment</strong>, select type <strong>Web app</strong>.</li>
                <li>Set <em>Execute as</em>: <strong>Me</strong>, and <em>Who has access</em>: <strong>Anyone</strong>.</li>
                <li>Copy the resulting Web App URL and paste it into the Web App URL box on this page.</li>
              </ol>
              <p className="mt-2 font-semibold text-ink">Updating from v3:</p>
              <ol className="list-decimal list-inside space-y-0.5">
                <li>Click <strong>Copy Code</strong> in this window.</li>
                <li>Open your Google Sheet → <strong>Extensions › Apps Script</strong>.</li>
                <li>Select everything in <code>Code.gs</code>, paste, and click <strong>Save</strong>.</li>
                <li>In the function list at the top, pick <strong><code>authorizeDrive</code></strong> and click <strong>Run</strong>. Allow access to Google Drive when Google asks. This happens once.</li>
                <li>Click <strong>Deploy › Manage deployments</strong>, then the pencil icon on your web app. Under <strong>Version</strong>, choose <strong>New version</strong>, then click <strong>Deploy</strong>. Your Web App URL stays the same, so nothing changes in this app.</li>
                <li>If you chose <strong>New deployment</strong> instead, copy the new Web App URL and paste it into the Web App URL box on this page.</li>
                <li>Click <strong>Test connection</strong>. It should say &quot;Script v4&quot;.</li>
              </ol>
            </div>

            {/* Code Body */}
            <div className="flex-1 overflow-auto p-4 bg-terminal-bg text-terminal-fg font-mono text-xs">
              <pre className="whitespace-pre">{scriptTemplate}</pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
