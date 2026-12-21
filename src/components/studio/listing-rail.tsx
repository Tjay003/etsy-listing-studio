"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Check, CheckSquare, Download, Loader2, Sparkles, Square, X } from "lucide-react";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import { SupplierImage } from "@/components/supplier-image";

export interface StudioRailProduct {
  id: string;
  item_number: number;
  title: string;
  status: string;
  reference_image_id: string | null;
  thumbnailUrl: string;
  latestDraft: {
    version: number;
    review_status: string;
  } | null;
  activeJob: {
    status: string;
    progress_percent: number | null;
  } | null;
}

type RailFilter = "all" | "needs_review" | "approved" | "no_copy";

const FILTER_OPTIONS: Array<{ id: RailFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "needs_review", label: "Needs Review" },
  { id: "approved", label: "Approved" },
  { id: "no_copy", label: "No Copy" },
];

function matchesFilter(item: StudioRailProduct, filter: RailFilter): boolean {
  if (filter === "all") return true;
  if (filter === "approved") {
    return item.latestDraft?.review_status === "approved";
  }
  if (filter === "needs_review") {
    return Boolean(item.latestDraft && item.latestDraft.review_status !== "approved");
  }
  return !item.latestDraft;
}

function CopyStatusChip({ item }: { item: StudioRailProduct }) {
  if (item.activeJob) {
    const label = item.activeJob.status === "queued" ? "Queued" : "Active";
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-line bg-warn-bg px-1.5 py-0.5 font-mono text-[10px] font-bold text-warn-fg whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-warn-fg animate-pulse" />
        {label}
      </span>
    );
  }

  if (item.latestDraft) {
    const isApproved = item.latestDraft.review_status === "approved";
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full border border-line px-1.5 py-0.5 font-mono text-[10px] font-bold whitespace-nowrap ${
          isApproved ? "bg-ok-bg text-ok-fg" : "bg-info-bg text-info-fg"
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            isApproved ? "bg-ok-fg" : "bg-info-fg"
          }`}
        />
        {isApproved ? "Approved" : `v${item.latestDraft.version} Review`}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-hair bg-bg-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted whitespace-nowrap">
      <span className="h-1.5 w-1.5 rounded-full bg-muted" />
      No copy
    </span>
  );
}

export function ListingRailContent({
  workspaceId,
  products,
  activeProductId,
  onNavigate,
  onClose,
  onProductsApproved,
}: {
  workspaceId?: string;
  products: StudioRailProduct[];
  activeProductId: string;
  onNavigate?: () => void;
  onClose?: () => void;
  onProductsApproved?: (productIds: string[]) => void;
}) {
  const [filter, setFilter] = useState<RailFilter>("all");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBatchQueueing, setIsBatchQueueing] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [isBatchApproving, setIsBatchApproving] = useState(false);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [approvalSummary, setApprovalSummary] = useState<{
    approvedItems: StudioRailProduct[];
    skippedCount: number;
  } | null>(null);

  useEffect(() => {
    if (!approvalSummary) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setApprovalSummary(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [approvalSummary]);

  useEffect(() => {
    setPendingId(null);
  }, [activeProductId]);

  const effectiveActiveId = pendingId ?? activeProductId;

  const filteredProducts = useMemo(
    () => products.filter((item) => matchesFilter(item, filter)),
    [products, filter]
  );

  const approvableSelectedIds = useMemo(
    () =>
      selectedIds.filter((id) => {
        const p = products.find((item) => item.id === id);
        return Boolean(p?.latestDraft && p.latestDraft.review_status !== "approved");
      }),
    [selectedIds, products]
  );

  async function handleRailBatchApprove() {
    if (!workspaceId || approvableSelectedIds.length === 0) return;
    setIsBatchApproving(true);
    setBatchNotice(null);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/batch-approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: approvableSelectedIds }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Batch approve failed (${res.status})`);
      }
      const approvedIds: string[] = Array.isArray(data.approvedProductIds)
        ? data.approvedProductIds
        : [];
      const approvedSet = new Set(approvedIds);
      if (approvedIds.length > 0) {
        onProductsApproved?.(approvedIds);
        setSelectedIds((prev) => prev.filter((id) => !approvedSet.has(id)));
      }
      const skipped = Number(data.skippedCount ?? 0);
      setApprovalSummary({
        approvedItems: products.filter((p) => approvedSet.has(p.id)),
        skippedCount: skipped,
      });
      setBatchNotice(
        skipped > 0
          ? `Approved ${approvedIds.length} listing(s) · ${skipped} skipped.`
          : `Approved ${approvedIds.length} listing(s).`
      );
    } catch (err) {
      setBatchNotice(
        err instanceof Error ? err.message : "Failed to approve listings."
      );
    } finally {
      setIsBatchApproving(false);
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllFiltered() {
    const filteredIds = filteredProducts.map((p) => p.id);
    const allSelected =
      filteredIds.length > 0 &&
      filteredIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  }

  async function handleRailBatchCopyAndI2I() {
    if (!workspaceId || selectedIds.length === 0) return;
    setIsBatchQueueing(true);
    setBatchNotice(null);
    try {
      const results = await Promise.allSettled(
        selectedIds.flatMap((productId) => [
          fetch(`/api/workspaces/${workspaceId}/jobs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ productId, kind: "copywriting.create" }),
          }),
          fetch(
            `/api/workspaces/${workspaceId}/products/${productId}/scene-prompts`,
            { method: "POST" }
          ),
        ])
      );
      const okCount = results.filter(
        (r) => r.status === "fulfilled" && (r.value as Response).ok
      ).length;
      setBatchNotice(
        `Queued ${okCount} Copy + I2I job(s) for ${selectedIds.length} listing(s).`
      );
    } catch {
      setBatchNotice("Failed to queue Copy + I2I jobs.");
    } finally {
      setIsBatchQueueing(false);
    }
  }

  async function handleRailBatchFlowZip() {
    if (!workspaceId || selectedIds.length === 0) return;
    setIsDownloadingZip(true);
    setBatchNotice(null);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/scene-prompts/batch-download`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: selectedIds }),
        }
      );
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const nameMatch = disposition.match(/filename="([^"]+)"/);
      const downloadName = nameMatch?.[1] || "flow-batch-prompts.zip";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBatchNotice(`Downloaded ${downloadName}.`);
    } catch (err) {
      setBatchNotice(
        err instanceof Error ? err.message : "Failed to download Flow ZIP."
      );
    } finally {
      setIsDownloadingZip(false);
    }
  }

  return (
    <div className="flex h-full flex-col bg-card">
      <div className="flex items-center justify-between gap-2 border-b-2 border-line px-3 py-2.5">
        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
          Listings ({filteredProducts.length}/{products.length})
        </span>
        <div className="flex items-center gap-1.5">
          {workspaceId && (
            <button
              type="button"
              onClick={() => {
                setSelectMode((prev) => !prev);
                setBatchNotice(null);
              }}
              className={`rounded-control border px-2 py-0.5 font-mono text-[10px] font-bold uppercase transition-colors cursor-pointer ${
                selectMode
                  ? "border-line bg-ink text-bg"
                  : "border-line bg-bg-2 text-ink hover:bg-accent-soft"
              }`}
            >
              {selectMode ? "Done" : "Select"}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close listings drawer"
              className="inline-flex h-7 w-7 items-center justify-center rounded-control border border-line bg-bg text-ink hover:bg-bg-2 cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {selectMode && (
        <div className="flex items-center justify-between border-b border-hair bg-bg-2/70 px-3 py-1.5 font-mono text-[11px]">
          <button
            type="button"
            onClick={toggleSelectAllFiltered}
            className="inline-flex items-center gap-1.5 font-bold text-ink hover:underline cursor-pointer"
          >
            {filteredProducts.length > 0 &&
            filteredProducts.every((p) => selectedIds.includes(p.id)) ? (
              <CheckSquare size={13} />
            ) : (
              <Square size={13} />
            )}
            <span>Select all</span>
          </button>
          <div className="flex items-center gap-2">
            <span className="font-bold text-ink">{selectedIds.length} sel</span>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-muted hover:text-ink underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Filter pills */}
      <div
        role="group"
        aria-label="Filter studio listings"
        className="flex flex-wrap items-center gap-1 border-b border-hair px-3 py-2 bg-bg-2/50"
      >
        {FILTER_OPTIONS.map((opt) => {
          const isActive = filter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              aria-pressed={isActive}
              className={`rounded-full border px-2 py-0.5 font-display text-[11px] font-bold transition-colors cursor-pointer ${
                isActive
                  ? "border-line bg-ink text-bg"
                  : "border-hair bg-card text-muted hover:border-line hover:text-ink"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
        {workspaceId &&
          !selectMode &&
          filteredProducts.length > 0 && (
            <button
              type="button"
              data-testid="rail-select-all-btn"
              onClick={() => {
                setSelectMode(true);
                setSelectedIds(filteredProducts.map((p) => p.id));
                setBatchNotice(null);
              }}
              className="ml-auto font-mono text-[10px] font-bold text-ink underline hover:opacity-80 cursor-pointer"
            >
              Select all ({filteredProducts.length})
            </button>
          )}
      </div>

      {/* Compact listing rows */}
      <nav
        aria-label="Shop listings"
        className="flex-1 overflow-y-auto p-2 flex flex-col gap-1.5"
      >
        {filteredProducts.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-muted">
            No listings match this filter.
          </div>
        ) : (
          filteredProducts.map((item) => {
            const isCurrent = item.id === effectiveActiveId;
            const isSelected = selectedIds.includes(item.id);
            const rowBody = (
              <>
                {selectMode && (
                  <span className="shrink-0 text-ink">
                    {isSelected ? <CheckSquare size={15} /> : <Square size={15} />}
                  </span>
                )}
                {/* 36x36 thumbnail */}
                <SupplierImage
                  src={item.thumbnailUrl}
                  alt=""
                  width={36}
                  height={36}
                  className="h-9 w-9 shrink-0 rounded-sm border border-line object-cover"
                />
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-[11px] font-bold text-ink shrink-0">
                      {formatItemNumber(item.item_number)}
                    </span>
                    <CopyStatusChip item={item} />
                  </div>
                  <span className="truncate text-xs font-semibold text-ink">
                    {item.title}
                  </span>
                </div>
              </>
            );

            if (selectMode) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleSelect(item.id)}
                  className={`group flex w-full items-center gap-2 rounded-control border-2 p-1.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-accent-soft border-line shadow-hard-xs"
                      : "border-transparent hover:border-line hover:bg-bg-2/70"
                  }`}
                >
                  {rowBody}
                </button>
              );
            }

            return (
              <Link
                key={item.id}
                href={`/studio/${item.id}`}
                prefetch={true}
                onClick={() => {
                  if (item.id !== activeProductId) {
                    setPendingId(item.id);
                  }
                  onNavigate?.();
                }}
                aria-current={isCurrent ? "page" : undefined}
                className={`group flex items-center gap-2 rounded-control border-2 p-1.5 transition-colors ${
                  isCurrent
                    ? "bg-accent-soft border-line shadow-hard-xs"
                    : "border-transparent hover:border-line hover:bg-bg-2/70"
                }`}
              >
                {rowBody}
              </Link>
            );
          })
        )}
      </nav>

      {selectMode && workspaceId && (
        <div className="border-t-2 border-line bg-bg-2 p-2.5 flex flex-col gap-2">
          {batchNotice && (
            <div className="flex items-start justify-between gap-1.5 rounded border border-line bg-card px-2 py-1 text-[11px] font-medium text-ink">
              <span>{batchNotice}</span>
              <button
                type="button"
                onClick={() => setBatchNotice(null)}
                className="font-bold text-muted hover:text-ink cursor-pointer"
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={handleRailBatchApprove}
            disabled={approvableSelectedIds.length === 0 || isBatchApproving}
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-control border-2 border-line bg-ok-bg px-2 font-display text-[11px] font-bold text-ok-fg shadow-hard-xs hover:opacity-90 disabled:opacity-50 cursor-pointer"
            title="Approve latest copy draft for selected listings"
          >
            {isBatchApproving ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Check size={12} strokeWidth={2.75} />
            )}
            <span>
              {approvableSelectedIds.length > 0
                ? `Approve Selected (${approvableSelectedIds.length})`
                : "Approve Selected"}
            </span>
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={handleRailBatchCopyAndI2I}
              disabled={selectedIds.length === 0 || isBatchQueueing}
              className="inline-flex h-8 items-center justify-center gap-1 rounded-control border-2 border-line bg-accent px-2 font-display text-[11px] font-bold text-accent-on shadow-hard-xs disabled:opacity-50 cursor-pointer"
              title="Queue $0 CLI Copy + I2I Prompts for selected listings"
            >
              {isBatchQueueing ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Sparkles size={12} />
              )}
              <span>Copy + I2I</span>
            </button>
            <button
              type="button"
              onClick={handleRailBatchFlowZip}
              disabled={selectedIds.length === 0 || isDownloadingZip}
              className="inline-flex h-8 items-center justify-center gap-1 rounded-control border-2 border-line bg-card px-2 font-display text-[11px] font-bold text-ink shadow-hard-xs hover:bg-bg disabled:opacity-50 cursor-pointer"
              title="Download batch Google Flow ZIP for selected listings"
            >
              {isDownloadingZip ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Download size={12} />
              )}
              <span>Flow ZIP</span>
            </button>
          </div>
        </div>
      )}

      {approvalSummary &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
            onClick={() => setApprovalSummary(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="batch-approval-summary-title"
              className="w-full max-w-md overflow-hidden rounded-card border-2 border-line bg-card text-ink shadow-hard-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b-2 border-line bg-bg-2 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line bg-ok-bg text-ok-fg">
                    <Check size={15} strokeWidth={2.75} aria-hidden="true" />
                  </span>
                  <h3
                    id="batch-approval-summary-title"
                    className="font-display text-sm font-bold text-ink"
                  >
                    Approved {approvalSummary.approvedItems.length} listing
                    {approvalSummary.approvedItems.length === 1 ? "" : "s"}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setApprovalSummary(null)}
                  aria-label="Close approval summary"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-control border border-line bg-card text-ink hover:bg-accent-soft cursor-pointer"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>

              <div className="max-h-[55vh] space-y-2 overflow-y-auto p-4">
                {approvalSummary.approvedItems.length === 0 ? (
                  <p className="text-xs text-muted">
                    No listings had an unapproved copy draft.
                  </p>
                ) : (
                  approvalSummary.approvedItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2.5 rounded-control border-2 border-line bg-bg p-2"
                    >
                      <SupplierImage
                        src={item.thumbnailUrl}
                        alt=""
                        width={36}
                        height={36}
                        className="h-9 w-9 shrink-0 rounded-sm border border-line object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-mono text-[11px] font-bold text-ink">
                          {formatItemNumber(item.item_number)}
                        </div>
                        <div className="truncate text-xs font-semibold text-ink">
                          {item.title}
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-ok-bg px-2 py-0.5 font-mono text-[10px] font-bold text-ok-fg">
                        <Check size={10} strokeWidth={2.75} aria-hidden="true" />
                        Approved
                      </span>
                    </div>
                  ))
                )}
                {approvalSummary.skippedCount > 0 && (
                  <p className="pt-1 text-[11px] font-medium text-muted">
                    {approvalSummary.skippedCount} item(s) skipped (no copy draft yet).
                  </p>
                )}
              </div>

              <div className="flex justify-end border-t-2 border-line bg-bg-2 px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => setApprovalSummary(null)}
                  className="btn-primary min-h-[34px] px-4 text-xs"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
