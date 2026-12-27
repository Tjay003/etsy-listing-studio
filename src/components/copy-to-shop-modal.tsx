"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Copy, Loader2, Package, Store, X } from "lucide-react";
import { StorageFullNotice } from "@/components/storage-full-notice";
import { runPool } from "@/lib/run-pool";
import { TRASH_URL } from "@/lib/single-file-upload";
import type {
  CloneProductsToShopResult,
  CopiedProductResult,
  SkippedProductResult,
} from "@/services/cross-shop-clone-service";

export interface CopyToShopProfileOption {
  id: string;
  shop_name: string;
}

export interface CopyToShopProductItem {
  id: string;
  title: string;
  itemNumberFormatted?: string;
}

export interface CopyToShopEstimateInput {
  productCount: number;
  copywritingMode: "cli_queue" | "direct_api";
  creditBalance: number;
  copyCreditsPerProduct: number;
  scenePromptCreditsPerProduct: number;
  queueCopywriting: boolean;
  queueFlowPrompts: boolean;
}

export interface CopyToShopEstimate {
  perProductSelectedCredits: number;
  totalEstimatedCredits: number;
  copyTotalCredits: number;
  flowPromptsTotalCredits: number;
  canAffordCopywriting: boolean;
  canAffordFlowPrompts: boolean;
  canAffordSelected: boolean;
}

export interface CopyToShopSummary {
  targetShopProfileId: string;
  targetShopName: string;
  copiedCount: number;
  skippedCount: number;
  skippedInTrashCount: number;
  queuedCopywritingCount: number;
  queuedFlowPromptsCount: number;
  queueFailedCount: number;
  copied: CopiedProductResult[];
  skipped: SkippedProductResult[];
}

export interface CopyToShopModalProps {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  currentShopId: string;
  shopProfiles: CopyToShopProfileOption[];
  products: CopyToShopProductItem[];
  copywritingMode: "cli_queue" | "direct_api";
  creditBalance: number;
  copyCreditsPerProduct: number;
  scenePromptCreditsPerProduct: number;
  onCompleted: (summary: CopyToShopSummary) => void;
}

export interface CopyToShopProgress {
  phase: "copying" | "queueing";
  completed: number;
  total: number;
  copiedCount: number;
  skippedCount: number;
  currentProductId?: string;
}

export interface ExecuteCopyToShopParams {
  workspaceId: string;
  targetShopProfileId: string;
  sourceProductIds: string[];
  copywritingMode: "cli_queue" | "direct_api";
  queueCopywriting: boolean;
  queueFlowPrompts: boolean;
  fetchImpl?: typeof fetch;
  onProgress?: (progress: CopyToShopProgress) => void;
  batchSize?: number;
}

export type ExecuteCopyToShopOutcome =
  | { kind: "completed"; summary: CopyToShopSummary }
  | { kind: "storage_full"; message: string; trashUrl: string | null }
  | { kind: "error"; message: string };

/** Computes credit cost and affordability for optional auto-queue actions. */
export function computeCopyToShopEstimate({
  productCount,
  copywritingMode,
  creditBalance,
  copyCreditsPerProduct,
  scenePromptCreditsPerProduct,
  queueCopywriting,
  queueFlowPrompts,
}: CopyToShopEstimateInput): CopyToShopEstimate {
  const count = Math.max(0, Math.floor(productCount));
  const isCloud = copywritingMode === "direct_api";
  const copyPer = isCloud ? Math.max(0, copyCreditsPerProduct) : 0;
  const flowPer = isCloud ? Math.max(0, scenePromptCreditsPerProduct) : 0;
  const copyTotalCredits = count * copyPer;
  const flowPromptsTotalCredits = count * flowPer;
  const perProductSelectedCredits =
    (queueCopywriting ? copyPer : 0) + (queueFlowPrompts ? flowPer : 0);
  const totalEstimatedCredits = count * perProductSelectedCredits;

  if (!isCloud || count === 0) {
    return {
      perProductSelectedCredits,
      totalEstimatedCredits,
      copyTotalCredits,
      flowPromptsTotalCredits,
      canAffordCopywriting: true,
      canAffordFlowPrompts: true,
      canAffordSelected: true,
    };
  }

  return {
    perProductSelectedCredits,
    totalEstimatedCredits,
    copyTotalCredits,
    flowPromptsTotalCredits,
    canAffordCopywriting:
      (queueCopywriting
        ? totalEstimatedCredits
        : totalEstimatedCredits + copyTotalCredits) <= creditBalance,
    canAffordFlowPrompts:
      (queueFlowPrompts
        ? totalEstimatedCredits
        : totalEstimatedCredits + flowPromptsTotalCredits) <= creditBalance,
    canAffordSelected: totalEstimatedCredits <= creditBalance,
  };
}

/** Formats a concise single-line post-copy status message. */
export function formatCopySummaryText(summary: CopyToShopSummary): string {
  const parts: string[] = [
    `Copied ${summary.copiedCount} ${summary.copiedCount === 1 ? "product" : "products"} to ${summary.targetShopName}`,
  ];

  if (summary.skippedCount > 0) {
    const trashNote =
      summary.skippedInTrashCount > 0
        ? ` (${summary.skippedInTrashCount} in Trash)`
        : "";
    parts.push(`skipped ${summary.skippedCount}${trashNote}`);
  }

  const totalQueued =
    summary.queuedCopywritingCount + summary.queuedFlowPromptsCount;
  if (totalQueued > 0) {
    parts.push(
      `queued ${totalQueued} ${totalQueued === 1 ? "job" : "jobs"}`
    );
  }

  if (summary.queueFailedCount > 0) {
    parts.push(
      `${summary.queueFailedCount} queue ${summary.queueFailedCount === 1 ? "request" : "requests"} failed`
    );
  }

  return `${parts.join(" · ")}.`;
}

const CLONE_BATCH_SIZE = 200;

/** Clones selected products to the target shop and optionally enqueues follow-up jobs. */
export async function executeCopyToShop({
  workspaceId,
  targetShopProfileId,
  sourceProductIds,
  copywritingMode,
  queueCopywriting,
  queueFlowPrompts,
  fetchImpl = fetch,
  onProgress,
  batchSize,
}: ExecuteCopyToShopParams): Promise<ExecuteCopyToShopOutcome> {
  if (sourceProductIds.length === 0) {
    return {
      kind: "error",
      message: "Select at least 1 product to copy",
    };
  }

  const copied: CopiedProductResult[] = [];
  const skipped: SkippedProductResult[] = [];
  let resolvedTargetShopId = targetShopProfileId;
  let resolvedTargetShopName = "";
  let copiedCount = 0;
  let skippedCount = 0;
  let skippedInTrashCount = 0;

  const totalProducts = sourceProductIds.length;
  const effectiveBatchSize = Math.max(
    1,
    batchSize ?? (onProgress ? 1 : CLONE_BATCH_SIZE)
  );

  for (let i = 0; i < totalProducts; i += effectiveBatchSize) {
    const chunk = sourceProductIds.slice(i, i + effectiveBatchSize);
    onProgress?.({
      phase: "copying",
      completed: i,
      total: totalProducts,
      copiedCount,
      skippedCount,
      currentProductId: chunk[0],
    });

    const cloneRes = await fetchImpl(
      `/api/workspaces/${workspaceId}/products/clone`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceProductIds: chunk,
          targetShopProfileId,
        }),
      }
    );

    const cloneBody = (await cloneRes.json().catch(() => null)) as
      | (Partial<CloneProductsToShopResult> & {
          error?: string;
          code?: string;
          trashUrl?: string | null;
        })
      | null;

    if (cloneRes.status === 507 || cloneBody?.code === "STORAGE_FULL") {
      return {
        kind: "storage_full",
        message:
          cloneBody?.error ||
          "Storage full. Empty Trash or delete old products to free space.",
        trashUrl: cloneBody?.trashUrl ?? TRASH_URL,
      };
    }

    if (!cloneRes.ok || !cloneBody) {
      return {
        kind: "error",
        message: cloneBody?.error || `Copy failed (${cloneRes.status})`,
      };
    }

    const chunkCopied = Array.isArray(cloneBody.copied) ? cloneBody.copied : [];
    const chunkSkipped = Array.isArray(cloneBody.skipped) ? cloneBody.skipped : [];
    copied.push(...chunkCopied);
    skipped.push(...chunkSkipped);
    resolvedTargetShopId = cloneBody.targetShopProfileId ?? resolvedTargetShopId;
    resolvedTargetShopName = cloneBody.targetShopName ?? resolvedTargetShopName;
    copiedCount += cloneBody.copiedCount ?? chunkCopied.length;
    skippedCount += cloneBody.skippedCount ?? chunkSkipped.length;
    skippedInTrashCount +=
      cloneBody.skippedInTrashCount ??
      chunkSkipped.filter((s) => s.inTrash).length;

    onProgress?.({
      phase: "copying",
      completed: Math.min(i + chunk.length, totalProducts),
      total: totalProducts,
      copiedCount,
      skippedCount,
      currentProductId: chunk[0],
    });
  }

  let queuedCopywritingCount = 0;
  let queuedFlowPromptsCount = 0;
  let queueFailedCount = 0;
  const totalQueueJobs =
    (queueCopywriting ? copied.length : 0) +
    (queueFlowPrompts ? copied.length : 0);
  let completedQueueJobs = 0;

  if (totalQueueJobs > 0) {
    onProgress?.({
      phase: "queueing",
      completed: 0,
      total: totalQueueJobs,
      copiedCount,
      skippedCount,
    });
  }

  if (copied.length > 0 && queueCopywriting) {
    const copySettled = await runPool(copied, 3, async (item) => {
      try {
        const res = await fetchImpl(`/api/workspaces/${workspaceId}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: item.targetProductId,
            kind: "copywriting.create",
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          throw new Error(err?.error || `Copywriting queue failed (${res.status})`);
        }
        return res;
      } finally {
        completedQueueJobs += 1;
        onProgress?.({
          phase: "queueing",
          completed: completedQueueJobs,
          total: totalQueueJobs,
          copiedCount,
          skippedCount,
          currentProductId: item.sourceProductId,
        });
      }
    });

    for (const r of copySettled) {
      if (r.status === "fulfilled") queuedCopywritingCount += 1;
      else queueFailedCount += 1;
    }
  }

  if (copied.length > 0 && queueFlowPrompts) {
    const flowPayload =
      copywritingMode === "direct_api" ? { mode: "cloud" } : {};
    const flowSettled = await runPool(copied, 3, async (item) => {
      try {
        const res = await fetchImpl(
          `/api/workspaces/${workspaceId}/products/${item.targetProductId}/scene-prompts`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(flowPayload),
          }
        );
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          throw new Error(err?.error || `Flow prompts queue failed (${res.status})`);
        }
        return res;
      } finally {
        completedQueueJobs += 1;
        onProgress?.({
          phase: "queueing",
          completed: completedQueueJobs,
          total: totalQueueJobs,
          copiedCount,
          skippedCount,
          currentProductId: item.sourceProductId,
        });
      }
    });

    for (const r of flowSettled) {
      if (r.status === "fulfilled") queuedFlowPromptsCount += 1;
      else queueFailedCount += 1;
    }
  }

  return {
    kind: "completed",
    summary: {
      targetShopProfileId: resolvedTargetShopId,
      targetShopName: resolvedTargetShopName,
      copiedCount,
      skippedCount,
      skippedInTrashCount,
      queuedCopywritingCount,
      queuedFlowPromptsCount,
      queueFailedCount,
      copied,
      skipped,
    },
  };
}

export interface CopyToShopSummaryBannerProps {
  summary: CopyToShopSummary;
  onSwitchShop: (summary: CopyToShopSummary) => void | Promise<void>;
  onDismiss: () => void;
  switching?: boolean;
}

/** Dismissible banner shown after copying products, with 1-click target shop switch. */
export function CopyToShopSummaryBanner({
  summary,
  onSwitchShop,
  onDismiss,
  switching = false,
}: CopyToShopSummaryBannerProps) {
  const toneClass =
    summary.copiedCount > 0 && summary.queueFailedCount === 0
      ? "bg-ok-bg text-ok-fg"
      : summary.queueFailedCount > 0
        ? "bg-warn-bg text-warn-fg"
        : "bg-info-bg text-info-fg";

  return (
    <div
      role="status"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-card border-2 border-line px-4 py-3 text-sm shadow-hard-sm ${toneClass}`}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-semibold">{formatCopySummaryText(summary)}</p>
        {summary.skippedInTrashCount > 0 && (
          <p className="text-xs opacity-90">
            {summary.skippedInTrashCount}{" "}
            {summary.skippedInTrashCount === 1 ? "item is" : "items are"} already
            in {summary.targetShopName}&apos;s Trash and{" "}
            {summary.skippedInTrashCount === 1 ? "was" : "were"} not duplicated.
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          disabled={switching}
          onClick={() => void onSwitchShop(summary)}
          className="btn-primary min-h-[34px] px-3 text-xs focus-ring"
        >
          {switching && (
            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          )}
          <span>Switch to {summary.targetShopName} →</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss copy summary"
          className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-line bg-card text-ink hover:bg-bg-2 cursor-pointer focus-ring"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function CopyToShopModal({
  open,
  onClose,
  workspaceId,
  currentShopId,
  shopProfiles,
  products,
  copywritingMode,
  creditBalance,
  copyCreditsPerProduct,
  scenePromptCreditsPerProduct,
  onCompleted,
}: CopyToShopModalProps) {
  const titleId = useId();
  const selectId = useId();

  const otherShops = useMemo(
    () => shopProfiles.filter((shop) => shop.id !== currentShopId),
    [shopProfiles, currentShopId]
  );

  const [targetShopId, setTargetShopId] = useState<string>(
    otherShops[0]?.id ?? ""
  );
  const [queueCopywriting, setQueueCopywriting] = useState(false);
  const [queueFlowPrompts, setQueueFlowPrompts] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progress, setProgress] = useState<CopyToShopProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState<{
    message: string;
    trashUrl: string | null;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setQueueCopywriting(false);
    setQueueFlowPrompts(false);
    setProgress(null);
    setError(null);
    setStorageFull(null);
    setTargetShopId((prev) =>
      otherShops.some((s) => s.id === prev) ? prev : (otherShops[0]?.id ?? "")
    );
  }, [open, otherShops]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isSubmitting, onClose]);

  const estimate = computeCopyToShopEstimate({
    productCount: products.length,
    copywritingMode,
    creditBalance,
    copyCreditsPerProduct,
    scenePromptCreditsPerProduct,
    queueCopywriting,
    queueFlowPrompts,
  });

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  if (!open) return null;

  const isCloudMode = copywritingMode === "direct_api";
  const copyCheckboxDisabled =
    isSubmitting || (!queueCopywriting && !estimate.canAffordCopywriting);
  const flowCheckboxDisabled =
    isSubmitting || (!queueFlowPrompts && !estimate.canAffordFlowPrompts);
  const hasCreditGateNotice =
    isCloudMode &&
    products.length > 0 &&
    (!estimate.canAffordCopywriting ||
      !estimate.canAffordFlowPrompts ||
      !estimate.canAffordSelected);

  const sourceShopName =
    shopProfiles.find((s) => s.id === currentShopId)?.shop_name || "Current Shop";
  const targetShopName =
    otherShops.find((s) => s.id === targetShopId)?.shop_name || "Target Shop";

  async function handleConfirm() {
    if (!targetShopId || products.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setProgress({
      phase: "copying",
      completed: 0,
      total: products.length,
      copiedCount: 0,
      skippedCount: 0,
      currentProductId: products[0]?.id,
    });
    setError(null);
    setStorageFull(null);

    try {
      const outcome = await executeCopyToShop({
        workspaceId,
        targetShopProfileId: targetShopId,
        sourceProductIds: products.map((p) => p.id),
        copywritingMode,
        queueCopywriting: queueCopywriting && estimate.canAffordSelected,
        queueFlowPrompts: queueFlowPrompts && estimate.canAffordSelected,
        onProgress: (next) => setProgress(next),
      });

      if (outcome.kind === "storage_full") {
        setStorageFull({
          message: outcome.message,
          trashUrl: outcome.trashUrl,
        });
        return;
      }

      if (outcome.kind === "error") {
        setError(outcome.message);
        return;
      }

      onCompleted(outcome.summary);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to copy products to shop."
      );
    } finally {
      setIsSubmitting(false);
      setProgress(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex w-full max-w-lg flex-col overflow-hidden rounded-card border-2 border-line bg-card text-ink shadow-hard-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b-2 border-line bg-bg-2 px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Copy size={18} className="shrink-0 text-accent" aria-hidden="true" />
              <h2
                id={titleId}
                className="font-display text-lg font-bold tracking-tight"
              >
                Copy to Shop
              </h2>
            </div>
            <p className="text-xs text-muted">
              Stage clean drafts in another Shop Profile without leaking copy or scenes.
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close Copy to Shop modal"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border-2 border-line bg-card text-ink hover:bg-accent-soft disabled:opacity-50 cursor-pointer focus-ring"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {otherShops.length === 0 ? (
          <div className="space-y-4 p-5">
            <div className="flex items-start gap-3 rounded-control border-2 border-line bg-bg-2 p-4">
              <Store size={20} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              <div className="space-y-1.5 text-sm">
                <p className="font-semibold text-ink">
                  You only have one Shop Profile right now.
                </p>
                <p className="text-xs text-muted leading-relaxed">
                  Create a second Shop Profile to scale winning products across shops with distinct brand voices and visual themes.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="btn-secondary min-h-[38px] px-4 text-xs focus-ring"
              >
                Close
              </button>
              <Link
                href="/shop-profiles"
                onClick={onClose}
                className="btn-primary min-h-[38px] px-4 text-xs focus-ring"
              >
                <span>Create another Shop Profile</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-4 p-5">
            <div className="rounded-control border border-hair bg-bg-2 px-3.5 py-2.5 text-xs">
              <span className="font-mono font-bold text-ink">
                {products.length}{" "}
                {products.length === 1 ? "product" : "products"}
              </span>{" "}
              <span className="text-muted">
                selected for draft copy (existing items in the target shop will be skipped).
              </span>
            </div>

            <div className="space-y-1.5">
              <label htmlFor={selectId} className="label text-xs">
                Target Shop Profile
              </label>
              <select
                id={selectId}
                value={targetShopId}
                disabled={isSubmitting}
                onChange={(e) => setTargetShopId(e.target.value)}
                className="input min-h-[40px] text-sm font-semibold focus-ring"
              >
                {otherShops.map((shop) => (
                  <option key={shop.id} value={shop.id}>
                    {shop.shop_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2.5 rounded-control border border-line bg-bg p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wide text-muted">
                  Optional Auto-Queue in Target Shop
                </span>
                {isCloudMode && (
                  <span className="font-mono text-xs font-semibold text-ink">
                    Balance: {creditBalance} cr · Est: {estimate.totalEstimatedCredits} cr
                  </span>
                )}
              </div>

              <label
                className={`flex items-start gap-2.5 text-sm ${
                  copyCheckboxDisabled
                    ? "cursor-not-allowed opacity-60"
                    : "cursor-pointer"
                }`}
              >
                <input
                  type="checkbox"
                  checked={queueCopywriting}
                  disabled={copyCheckboxDisabled}
                  onChange={(e) => setQueueCopywriting(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-accent cursor-pointer disabled:cursor-not-allowed focus-ring"
                />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-ink">Queue Copywriting</span>
                  {isCloudMode && (
                    <span className="ml-2 font-mono text-xs text-muted">
                      ~{estimate.copyTotalCredits} cr
                    </span>
                  )}
                </span>
              </label>

              <label
                className={`flex items-start gap-2.5 text-sm ${
                  flowCheckboxDisabled
                    ? "cursor-not-allowed opacity-60"
                    : "cursor-pointer"
                }`}
              >
                <input
                  type="checkbox"
                  checked={queueFlowPrompts}
                  disabled={flowCheckboxDisabled}
                  onChange={(e) => setQueueFlowPrompts(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-accent cursor-pointer disabled:cursor-not-allowed focus-ring"
                />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-ink">
                    Queue Google Flow Prompt Pack
                  </span>
                  {isCloudMode && (
                    <span className="ml-2 font-mono text-xs text-muted">
                      ~{estimate.flowPromptsTotalCredits} cr
                    </span>
                  )}
                </span>
              </label>

              {hasCreditGateNotice && (
                <p
                  role="status"
                  className="rounded-control border border-line bg-warn-bg px-3 py-2 text-xs font-semibold text-warn-fg"
                >
                  Credit balance ({creditBalance} cr) is too low for the disabled auto-queue option(s). Free draft copy is still available.
                </p>
              )}
            </div>

            {isSubmitting && progress && (() => {
              const pct =
                progress.total > 0
                  ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
                  : 0;
              const activeItem = progress.currentProductId
                ? productById.get(progress.currentProductId)
                : undefined;
              const activeLabel =
                progress.phase === "queueing"
                  ? "Queueing AI jobs in target shop…"
                  : activeItem
                    ? `${activeItem.itemNumberFormatted ? `${activeItem.itemNumberFormatted} · ` : ""}${activeItem.title}`
                    : "Transferring listings…";
              const remaining = Math.max(0, progress.total - progress.completed);

              return (
                <div
                  role="status"
                  aria-live="polite"
                  className="space-y-3 rounded-control border-2 border-line bg-bg-2 p-4 shadow-hard-sm"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="flex min-w-0 max-w-[34%] items-center gap-1.5 rounded-control border-2 border-line bg-card px-2 py-1.5 shadow-hard-xs">
                      <Store size={13} className="shrink-0 text-ink" aria-hidden="true" />
                      <span className="truncate font-display text-[11px] font-bold text-ink">
                        {sourceShopName}
                      </span>
                    </div>

                    <div
                      className="relative h-7 flex-1 overflow-hidden"
                      style={{ ["--track-span" as string]: "140px" }}
                      aria-hidden="true"
                    >
                      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-2 border-dashed border-line" />
                      {[0, 0.5, 1].map((delay) => (
                        <span
                          key={delay}
                          style={{ animationDelay: `${delay}s` }}
                          className="transfer-packet absolute left-0 top-1/2 -mt-2.5 flex h-5 w-5 items-center justify-center rounded border-2 border-line bg-accent text-accent-on shadow-hard-xs"
                        >
                          <Package size={11} />
                        </span>
                      ))}
                    </div>

                    <div className="flex min-w-0 max-w-[34%] items-center gap-1.5 rounded-control border-2 border-line bg-accent-soft px-2 py-1.5 shadow-hard-xs">
                      <Store size={13} className="shrink-0 text-ink" aria-hidden="true" />
                      <span className="truncate font-display text-[11px] font-bold text-ink">
                        {targetShopName}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate font-semibold text-ink">
                        {activeLabel}
                      </span>
                      <span className="shrink-0 font-mono font-bold text-ink">
                        {progress.completed}/{progress.total} ({pct}%)
                      </span>
                    </div>

                    <div
                      role="progressbar"
                      aria-label={
                        progress.phase === "queueing"
                          ? "Queueing progress"
                          : "Copy transfer progress"
                      }
                      aria-valuenow={progress.completed}
                      aria-valuemin={0}
                      aria-valuemax={progress.total}
                      className="h-3.5 w-full overflow-hidden rounded-control border-2 border-line bg-card"
                    >
                      <div
                        className="transfer-bar-stripes h-full bg-accent transition-[width] duration-200 ease-out"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-semibold text-muted">
                      <span className="rounded border border-line bg-ok-bg px-1.5 py-0.5 text-ok-fg">
                        Copied: {progress.copiedCount}
                      </span>
                      {progress.skippedCount > 0 && (
                        <span className="rounded border border-line bg-warn-bg px-1.5 py-0.5 text-warn-fg">
                          Skipped: {progress.skippedCount}
                        </span>
                      )}
                      <span className="rounded border border-hair bg-card px-1.5 py-0.5 text-ink">
                        Remaining: {remaining}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {storageFull && (
              <StorageFullNotice
                message={storageFull.message}
                trashUrl={storageFull.trashUrl}
              />
            )}

            {error && (
              <div
                role="alert"
                className="rounded-control border-2 border-line bg-danger-bg px-3 py-2.5 text-xs font-semibold text-danger-fg"
              >
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onClose}
                className="btn-secondary min-h-[38px] px-4 text-xs focus-ring"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  isSubmitting ||
                  !targetShopId ||
                  products.length === 0 ||
                  (isCloudMode && !estimate.canAffordSelected)
                }
                onClick={() => void handleConfirm()}
                className="btn-primary min-h-[38px] px-4 text-xs focus-ring"
              >
                {isSubmitting && (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                )}
                <span>
                  {isSubmitting
                    ? "Copying..."
                    : `Copy ${products.length} ${products.length === 1 ? "Product" : "Products"}`}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
