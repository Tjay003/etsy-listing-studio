"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Link as LinkIcon,
  Upload,
  Zap,
  Trash2,
  RotateCcw,
  Search,
  ExternalLink,
  Pause,
  CheckSquare,
  Square,
  Loader2,
  Eye,
  AlertTriangle,
  Ban,
  X,
} from "lucide-react";
import type { ProductWithDetails } from "@/services/ingest-service";
import type { JobRecord } from "@/services/copywriting-service";
import { ScrapedDetailsModal } from "@/components/scraped-details-modal";
import { CopywriterFlowModal } from "@/components/studio/copywriter-flow-modal";

export interface ProductCopyStatus {
  latestDraft: { version: number; review_status: string } | null;
  latestJob: JobRecord | null;
}

interface PipelineStat {
  label: string;
  statusKey: string;
  count: number;
  bg: string;
  btnBg: string;
  btnBorder: string;
}

export function CatalogClientView({
  workspaceId,
  shopProfileId,
  nextItemNumber,
  products: initialProducts,
  pipelineCounts,
  currentStatus,
  initialSearch,
  billingEnabled = false,
  scenesEnabled = true,
  copywritingMode = "cli_queue",
  copyStatusMap: initialCopyStatusMap = {},
}: {
  workspaceId: string;
  shopProfileId: string;
  nextItemNumber: number;
  products: ProductWithDetails[];
  pipelineCounts: Record<string, number>;
  currentStatus: string;
  initialSearch: string;
  billingEnabled?: boolean;
  scenesEnabled?: boolean;
  copywritingMode?: "cli_queue" | "direct_api";
  copyStatusMap?: Record<string, ProductCopyStatus>;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState(initialSearch);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceInput, setPriceInput] = useState("");
  const [detailsProductId, setDetailsProductId] = useState<string | null>(null);
  const [copyStatusMap, setCopyStatusMap] = useState<
    Record<string, ProductCopyStatus>
  >(initialCopyStatusMap);
  const [flowModalProductId, setFlowModalProductId] = useState<string | null>(
    null
  );
  const prevActiveJobIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setCopyStatusMap(initialCopyStatusMap);
  }, [initialCopyStatusMap]);

  const hasActiveJobs = Object.values(copyStatusMap).some(
    (s) =>
      s.latestJob?.status === "queued" || s.latestJob?.status === "processing"
  );

  const pollJobs = useCallback(async () => {
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/jobs`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      const jobs: JobRecord[] = Array.isArray(data.jobs) ? data.jobs : [];

      const latestByProduct = new Map<string, JobRecord>();
      for (const job of jobs) {
        if (
          job.kind !== "copywriting.create" &&
          job.kind !== "copywriting.tweak"
        ) {
          continue;
        }
        if (!latestByProduct.has(job.product_id)) {
          latestByProduct.set(job.product_id, job);
        }
      }

      let completedTransition = false;
      const nextActiveIds = new Set<string>();

      setCopyStatusMap((prev) => {
        const next: Record<string, ProductCopyStatus> = { ...prev };
        for (const [productId, job] of latestByProduct.entries()) {
          const existing = prev[productId] || {
            latestDraft: null,
            latestJob: null,
          };
          next[productId] = {
            ...existing,
            latestJob: job,
          };
          if (job.status === "queued" || job.status === "processing") {
            nextActiveIds.add(job.id);
          } else if (
            job.status === "completed" &&
            prevActiveJobIdsRef.current.has(job.id)
          ) {
            completedTransition = true;
          }
        }
        return next;
      });

      prevActiveJobIdsRef.current = nextActiveIds;

      if (completedTransition) {
        startTransition(() => {
          router.refresh();
        });
      }
    } catch (err) {
      console.error("Failed to poll catalog jobs:", err);
    }
  }, [workspaceId, router]);

  useEffect(() => {
    const activeIds = new Set<string>();
    for (const status of Object.values(copyStatusMap)) {
      if (
        status.latestJob &&
        (status.latestJob.status === "queued" ||
          status.latestJob.status === "processing")
      ) {
        activeIds.add(status.latestJob.id);
      }
    }
    prevActiveJobIdsRef.current = activeIds;
  }, [copyStatusMap]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const intervalId = window.setInterval(() => {
      void pollJobs();
    }, 2500);
    return () => window.clearInterval(intervalId);
  }, [hasActiveJobs, pollJobs]);

  const totalProducts = Object.values(pipelineCounts).reduce((a, b) => a + b, 0);

  const pipelineStages: PipelineStat[] = [
    {
      label: "All",
      statusKey: "all",
      count: totalProducts,
      bg: "var(--ink)",
      btnBg: currentStatus === "all" ? "var(--bg-2)" : "var(--card)",
      btnBorder: currentStatus === "all" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Draft",
      statusKey: "draft",
      count: pipelineCounts.draft || 0,
      bg: "#A8A29E",
      btnBg: currentStatus === "draft" ? "var(--bg-2)" : "var(--card)",
      btnBorder: currentStatus === "draft" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Approved",
      statusKey: "approved",
      count: pipelineCounts.approved || 0,
      bg: "var(--ok-bg)",
      btnBg: currentStatus === "approved" ? "var(--bg-2)" : "var(--card)",
      btnBorder: currentStatus === "approved" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Published",
      statusKey: "published",
      count: pipelineCounts.published || 0,
      bg: "var(--accent)",
      btnBg: currentStatus === "published" ? "var(--bg-2)" : "var(--card)",
      btnBorder: currentStatus === "published" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Trash",
      statusKey: "trashed",
      count: pipelineCounts.trashed || 0,
      bg: "var(--danger-bg)",
      btnBg: currentStatus === "trashed" ? "var(--bg-2)" : "var(--card)",
      btnBorder: currentStatus === "trashed" ? "var(--line)" : "var(--hair)",
    },
  ];

  function handleFilter(statusKey: string) {
    const url = new URL(window.location.href);
    if (statusKey === "all") url.searchParams.delete("status");
    else url.searchParams.set("status", statusKey);
    startTransition(() => {
      router.push(url.pathname + url.search);
    });
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const url = new URL(window.location.href);
    if (search.trim()) url.searchParams.set("search", search.trim());
    else url.searchParams.delete("search");
    startTransition(() => {
      router.push(url.pathname + url.search);
    });
  }

  function toggleSelectAll() {
    if (selectedIds.length === initialProducts.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(initialProducts.map((p) => p.id));
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  }

  async function handleToggleTrash(product: ProductWithDetails) {
    const isTrashed = Boolean(product.trashed_at);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trashed: !isTrashed }),
        }
      );
      if (res.ok) {
        startTransition(() => {
          router.refresh();
        });
      }
    } catch (err) {
      console.error("Trash toggle failed:", err);
    }
  }

  async function handleSavePrice(productId: string) {
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${productId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quotation_price: priceInput }),
        }
      );
      if (res.ok) {
        setEditingPriceId(null);
        startTransition(() => {
          router.refresh();
        });
      }
    } catch (err) {
      console.error("Save price failed:", err);
    }
  }

  const [isBatchGenerating, setIsBatchGenerating] = useState(false);
  const [batchMessage, setBatchMessage] = useState<string | null>(null);

  const ungeneratedProducts = initialProducts.filter((p) => {
    const status = copyStatusMap[p.id];
    const hasDraft = Boolean(status?.latestDraft);
    const hasActiveJob =
      status?.latestJob?.status === "queued" ||
      status?.latestJob?.status === "processing";
    return !hasDraft && !hasActiveJob;
  });

  async function handleBatchGenerate() {
    const targetProductIds =
      selectedIds.length > 0
        ? selectedIds
        : ungeneratedProducts.map((p) => p.id);

    if (targetProductIds.length === 0) return;

    setIsBatchGenerating(true);
    setBatchMessage(null);

    try {
      const results = await Promise.allSettled(
        targetProductIds.map((productId) =>
          fetch(`/api/workspaces/${workspaceId}/jobs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              productId,
              kind: "copywriting.create",
            }),
          })
        )
      );

      const successful = results.filter(
        (r) => r.status === "fulfilled" && (r.value as Response).ok
      ).length;

      setBatchMessage(`Enqueued copywriting jobs for ${successful} product(s).`);
      setSelectedIds([]);
      await pollJobs();
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Batch generate failed:", err);
      setBatchMessage("Failed to enqueue batch jobs.");
    } finally {
      setIsBatchGenerating(false);
    }
  }

  function renderCopyStatusBadge(productId: string) {
    const status = copyStatusMap[productId];
    const latestJob = status?.latestJob ?? null;
    const latestDraft = status?.latestDraft ?? null;

    if (
      latestJob &&
      (latestJob.status === "queued" || latestJob.status === "processing")
    ) {
      const pct = Math.max(0, Math.min(100, latestJob.progress_percent ?? 0));
      return (
        <button
          type="button"
          onClick={() => setFlowModalProductId(productId)}
          className="chip inline-flex cursor-pointer items-center gap-1.5 border border-line bg-warn-bg text-warn-fg font-mono text-[11px] font-bold whitespace-nowrap hover:opacity-90"
          title="Inspect live AI copywriting flow or cancel job"
        >
          <Loader2 size={12} className="shrink-0 animate-spin" />
          <span>
            {latestJob.status === "queued" ? "Queued" : `Processing ${pct}%`}
          </span>
        </button>
      );
    }

    if (latestDraft) {
      const isApproved = latestDraft.review_status === "approved";
      return (
        <span
          className={`chip inline-flex items-center border whitespace-nowrap font-mono text-[11px] font-bold ${
            isApproved
              ? "bg-ok-bg text-ok-fg border-line"
              : "bg-info-bg text-info-fg border-line"
          }`}
        >
          v{latestDraft.version} · {isApproved ? "Approved" : "Review"}
        </span>
      );
    }

    if (latestJob?.status === "failed" || latestJob?.status === "cancelled") {
      const isFailed = latestJob.status === "failed";
      return (
        <button
          type="button"
          onClick={() => setFlowModalProductId(productId)}
          className={`chip inline-flex cursor-pointer items-center gap-1 border whitespace-nowrap font-mono text-[11px] font-bold hover:opacity-90 ${
            isFailed
              ? "bg-danger-bg text-danger-fg border-line"
              : "bg-bg-2 text-muted border-hair"
          }`}
          title="Inspect job details"
        >
          {isFailed ? (
            <AlertTriangle size={11} className="shrink-0" />
          ) : (
            <Ban size={11} className="shrink-0" />
          )}
          <span>{isFailed ? "Failed" : "Cancelled"}</span>
        </button>
      );
    }

    return (
      <span className="chip inline-flex items-center border border-hair bg-bg-2 text-muted whitespace-nowrap font-mono text-[11px]">
        No copy yet
      </span>
    );
  }

  const selectedCount = selectedIds.length;
  const creditsPerProduct = scenesEnabled ? 17 : 1;
  const estimatedCredits = selectedCount * creditsPerProduct;

  return (
    <div className="flex flex-col gap-6">
      {/* Top Banner & Quick Actions */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-3xl font-bold tracking-tight">
            Catalog & Ingest
          </h1>
          <span className="text-sm text-muted">
            {totalProducts} source products in Shop · next item{" "}
            <span className="font-mono font-semibold text-ink">
              #{String(nextItemNumber).padStart(3, "0")}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/harvest"
            className="btn-secondary flex items-center gap-2 whitespace-nowrap"
          >
            <LinkIcon size={16} />
            <span>Paste AliExpress URLs</span>
          </Link>

          <Link
            href="/harvest#dropzone"
            className="btn-secondary flex items-center gap-2 whitespace-nowrap"
          >
            <Upload size={16} />
            <span>Upload raw photos</span>
          </Link>

          <button
            onClick={handleBatchGenerate}
            disabled={
              isBatchGenerating ||
              (selectedCount === 0 && ungeneratedProducts.length === 0)
            }
            className="btn-primary flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
            title="Batch generate copywriting jobs for selected or ungenerated products"
          >
            {isBatchGenerating ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Zap size={16} />
            )}
            <span>
              {scenesEnabled
                ? "Batch Generate Copy & Scenes"
                : "Batch Generate Copy"}
            </span>
            <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-xs font-semibold text-bg whitespace-nowrap">
              {selectedCount > 0
                ? billingEnabled
                  ? `${selectedCount} selected · ${estimatedCredits} cr`
                  : `${selectedCount} selected`
                : `${ungeneratedProducts.length} needing copy`}
            </span>
          </button>
        </div>
      </div>

      {batchMessage && (
        <div className="flex items-center justify-between rounded-control border-2 border-line bg-card p-3 text-sm font-semibold shadow-hard-xs">
          <span>{batchMessage}</span>
          <button
            onClick={() => setBatchMessage(null)}
            className="text-xs text-muted hover:text-ink font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Pipeline Summary Bar & Bulk Harvest Card */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Pipeline Bar (Span 2) */}
        <section className="card flex flex-col gap-4 p-5 lg:col-span-2">
          <div className="flex items-start justify-between">
            <div className="flex flex-col gap-1">
              <h2 className="font-display text-lg font-bold">Pipeline</h2>
              <span className="text-xs text-muted">
                Where each product sits right now
              </span>
            </div>
            <span className="font-display text-2xl font-bold">
              {totalProducts}
            </span>
          </div>

          {/* Stacked bar */}
          <div className="flex h-7 overflow-hidden rounded-md border-2 border-line">
            {pipelineStages.slice(1).map((stage) => {
              const pct =
                totalProducts > 0
                  ? Math.max(0, Math.round((stage.count / totalProducts) * 100))
                  : 0;
              if (pct === 0) return null;
              return (
                <div
                  key={stage.statusKey}
                  style={{ width: `${pct}%`, background: stage.bg }}
                  className="border-r-2 border-line last:border-r-0"
                  title={`${stage.label}: ${stage.count}`}
                />
              );
            })}
          </div>

          {/* Filter Pills */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {pipelineStages.map((stage) => (
              <button
                key={stage.statusKey}
                onClick={() => handleFilter(stage.statusKey)}
                style={{
                  background: stage.btnBg,
                  borderColor: stage.btnBorder,
                }}
                className="flex flex-col items-start gap-1 rounded-lg border-2 p-2.5 text-left transition hover:bg-bg-2"
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <span
                    className="h-2.5 w-2.5 rounded-sm border border-line"
                    style={{ background: stage.bg }}
                  />
                  {stage.label}
                </span>
                <span className="font-display text-lg font-bold">
                  {stage.count}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Bulk Harvest Active Card */}
        <section className="card flex flex-col gap-3.5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-line bg-ok" />
              <h2 className="font-display text-lg font-bold whitespace-nowrap">Bulk Harvest Queue</h2>
            </div>
            <Link
              href="/harvest"
              className="shrink-0 whitespace-nowrap font-mono text-xs font-semibold text-accent hover:underline"
            >
              Open queue →
            </Link>
          </div>
          <div className="h-3 overflow-hidden rounded-full border-2 border-line bg-bg-2">
            <div
              className="h-full border-r-2 border-line bg-accent"
              style={{ width: "40%" }}
            />
          </div>
          <div className="flex flex-col gap-1 rounded-lg border border-hair bg-bg-2 p-2.5">
            <span className="font-mono text-[11px] font-semibold text-muted">
              CHROME EXTENSION LINKED
            </span>
            <span className="truncate font-mono text-xs font-medium">
              Harvest AliExpress products directly via MV3 Extension
            </span>
            <span className="text-xs text-muted">
              Stores remote CDN images with 0 MB bucket cost
            </span>
          </div>
          <div className="mt-auto flex flex-wrap gap-2">
            <Link
              href="/harvest"
              className="btn-secondary flex min-h-[40px] flex-1 basis-[120px] items-center justify-center gap-1.5 whitespace-nowrap px-3 py-2 text-xs"
            >
              <Pause size={14} className="shrink-0" />
              <span>Queue settings</span>
            </Link>
            <Link
              href="/harvest"
              className="btn-dark flex min-h-[40px] flex-1 basis-[120px] items-center justify-center whitespace-nowrap px-3 py-2 text-xs"
            >
              Harvest links
            </Link>
          </div>
        </section>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form
          onSubmit={handleSearchSubmit}
          className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-md"
        >
          <div className="relative min-w-0 flex-1">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item #, title, supplier link..."
              className="input pl-9"
            />
          </div>
          <button type="submit" className="btn-secondary min-h-[44px] whitespace-nowrap">
            Search
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedIds(ungeneratedProducts.map((p) => p.id))}
            disabled={ungeneratedProducts.length === 0}
            className="btn-secondary min-h-[36px] whitespace-nowrap px-3 py-1.5 text-xs disabled:opacity-50"
          >
            Select ungenerated ({ungeneratedProducts.length})
          </button>

          {selectedCount > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="btn-secondary inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap px-2.5 py-1.5 text-xs"
            >
              <X size={13} />
              <span>Clear</span>
            </button>
          )}

          <span className="whitespace-nowrap text-xs text-muted">
            Showing {initialProducts.length} items
          </span>
        </div>
      </div>

      {/* Product Catalog: Compact Card List (< xl) & Desktop Table (xl+) */}
      <div className="card overflow-hidden">
        {/* Compact Card List (< 1280px) */}
        <div className="xl:hidden">
          {initialProducts.length > 0 && (
            <div className="flex items-center justify-between border-b-2 border-line bg-bg-2 px-3.5 py-2.5 text-xs font-semibold text-muted">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="flex cursor-pointer items-center gap-2 text-ink"
              >
                {selectedIds.length === initialProducts.length ? (
                  <CheckSquare size={16} />
                ) : (
                  <Square size={16} />
                )}
                <span>Select all ({initialProducts.length})</span>
              </button>
              {selectedCount > 0 && (
                <span className="font-mono text-xs font-bold text-ink">
                  {selectedCount} selected
                </span>
              )}
            </div>
          )}

          {initialProducts.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted">
              No products found. Paste AliExpress URLs or drop raw supplier
              photos to begin.
            </div>
          ) : (
            <div className="divide-y divide-hair">
              {initialProducts.map((p) => {
                const isSelected = selectedIds.includes(p.id);
                const isTrashed = Boolean(p.trashed_at);

                return (
                  <div
                    key={p.id}
                    className={`flex flex-col gap-3 p-3.5 sm:p-4 transition ${
                      isSelected ? "bg-accent-soft" : "hover:bg-bg/40"
                    } ${isTrashed ? "opacity-60" : ""}`}
                  >
                    {/* Top Row: Checkbox + #ITEM + Thumbnail + Title + Source + Actions */}
                    <div className="flex flex-wrap items-start justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <button
                          type="button"
                          onClick={() => toggleSelect(p.id)}
                          aria-label={`Select ${p.itemNumberFormatted}`}
                          className="mt-1 shrink-0 cursor-pointer text-ink"
                        >
                          {isSelected ? (
                            <CheckSquare size={16} />
                          ) : (
                            <Square size={16} />
                          )}
                        </button>

                        {p.thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={p.thumbnailUrl}
                            alt=""
                            className="h-11 w-11 shrink-0 rounded-lg border border-line object-cover"
                          />
                        ) : (
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line bg-bg-2 font-mono text-xs">
                            IMG
                          </div>
                        )}

                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-bold text-ink">
                              {p.itemNumberFormatted}
                            </span>
                            {p.source_domain === "manual" ? (
                              <span className="whitespace-nowrap rounded bg-bg-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">
                                raw upload · R2
                              </span>
                            ) : (
                              <span className="whitespace-nowrap rounded bg-ok-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ok-fg">
                                aliexpress.com · CDN linked
                              </span>
                            )}
                            {p.source_url && (
                              <a
                                href={p.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] text-muted hover:underline"
                              >
                                <span>link</span>
                                <ExternalLink size={10} />
                              </a>
                            )}
                          </div>
                          <span className="line-clamp-2 text-sm font-semibold leading-snug text-ink">
                            {p.title || "Untitled Product"}
                          </span>
                        </div>
                      </div>

                      {/* Compact Action Buttons */}
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailsProductId(p.id)}
                          className="btn-secondary min-h-[30px] whitespace-nowrap px-2 py-1 text-xs"
                          title="Inspect scraped details"
                        >
                          <Eye size={13} />
                          <span>Details</span>
                        </button>

                        <Link
                          href={`/studio/${p.id}`}
                          className="btn-secondary min-h-[30px] whitespace-nowrap px-2 py-1 text-xs"
                          title="Open in Studio"
                        >
                          Studio
                        </Link>

                        <button
                          type="button"
                          onClick={() => handleToggleTrash(p)}
                          className="btn-secondary min-h-[30px] shrink-0 p-1.5 text-muted hover:text-danger-fg"
                          title={isTrashed ? "Restore" : "Move to Trash"}
                          aria-label={isTrashed ? "Restore" : "Move to Trash"}
                        >
                          {isTrashed ? (
                            <RotateCcw size={14} />
                          ) : (
                            <Trash2 size={14} />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Bottom Metadata Row */}
                    <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
                      <span className="chip border bg-bg-2 font-mono text-[11px] whitespace-nowrap">
                        M {p.imageCounts.main} · V {p.imageCounts.variation} · D{" "}
                        {p.imageCounts.description}
                      </span>
                      {renderCopyStatusBadge(p.id)}
                      <span className="chip border bg-bg-2 text-[11px] whitespace-nowrap">
                        Scenes: {p.edited_photos_ready ? "Ready" : "0 / 4"}
                      </span>

                      <div className="ml-auto flex items-center">
                        {editingPriceId === p.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={priceInput}
                              onChange={(e) => setPriceInput(e.target.value)}
                              className="w-20 rounded border border-line px-1.5 py-0.5 font-mono text-xs"
                              placeholder="$0.00"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => handleSavePrice(p.id)}
                              className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold text-bg"
                            >
                              ✓
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingPriceId(null)}
                              className="text-xs text-muted"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPriceId(p.id);
                              setPriceInput(p.quotation_price || "");
                            }}
                            className="whitespace-nowrap font-mono text-xs font-semibold text-accent-text hover:underline"
                          >
                            {p.quotation_price || "+ Add Price"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Desktop Table (>= 1280px, fits inside ~968px with zero horizontal scroll) */}
        <div className="hidden xl:block">
          <table className="w-full table-auto border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-line bg-bg-2 text-xs font-semibold text-muted">
                <th className="w-9 px-2 py-2.5 text-center">
                  <button
                    onClick={toggleSelectAll}
                    className="cursor-pointer text-ink"
                    title="Select All"
                  >
                    {selectedIds.length === initialProducts.length &&
                    initialProducts.length > 0 ? (
                      <CheckSquare size={16} />
                    ) : (
                      <Square size={16} />
                    )}
                  </button>
                </th>
                <th className="px-2 py-2.5 font-mono whitespace-nowrap">#ITEM</th>
                <th className="px-2 py-2.5 min-w-0">PRODUCT / SOURCE</th>
                <th className="px-2 py-2.5 font-mono whitespace-nowrap">IMAGES</th>
                <th className="px-2 py-2.5 whitespace-nowrap">COPY</th>
                <th className="px-2 py-2.5 whitespace-nowrap">SCENES</th>
                <th className="px-2 py-2.5 whitespace-nowrap">QUOTATION</th>
                <th className="px-2 py-2.5 text-right whitespace-nowrap">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {initialProducts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-12 text-center text-muted">
                    No products found. Paste AliExpress URLs or drop raw supplier
                    photos to begin.
                  </td>
                </tr>
              ) : (
                initialProducts.map((p) => {
                  const isSelected = selectedIds.includes(p.id);
                  const isTrashed = Boolean(p.trashed_at);

                  return (
                    <tr
                      key={p.id}
                      className={`border-b border-hair transition hover:bg-card ${
                        isSelected ? "bg-accent-soft" : ""
                      } ${isTrashed ? "opacity-60" : ""}`}
                    >
                      {/* Checkbox */}
                      <td className="px-2 py-2.5 text-center">
                        <button
                          onClick={() => toggleSelect(p.id)}
                          className="cursor-pointer text-ink"
                        >
                          {isSelected ? (
                            <CheckSquare size={16} />
                          ) : (
                            <Square size={16} />
                          )}
                        </button>
                      </td>

                      {/* Item # */}
                      <td className="px-2 py-2.5 font-mono font-bold text-ink whitespace-nowrap">
                        {p.itemNumberFormatted}
                      </td>

                      {/* Title + Thumbnail + Source */}
                      <td className="px-2 py-2.5 min-w-0">
                        <div className="flex min-w-0 items-center gap-2.5">
                          {p.thumbnailUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={p.thumbnailUrl}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded-lg border border-line object-cover"
                            />
                          ) : (
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-bg-2 font-mono text-xs">
                              IMG
                            </div>
                          )}
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <span className="truncate font-semibold text-ink max-w-[200px] 2xl:max-w-[360px]">
                              {p.title || "Untitled Product"}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                              {p.source_domain === "manual" ? (
                                <span className="whitespace-nowrap rounded bg-bg-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">
                                  raw upload · R2
                                </span>
                              ) : (
                                <span className="whitespace-nowrap rounded bg-ok-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ok-fg">
                                  aliexpress.com · CDN linked
                                </span>
                              )}
                              {p.source_url && (
                                <a
                                  href={p.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-0.5 whitespace-nowrap hover:underline"
                                >
                                  <span>link</span>
                                  <ExternalLink size={10} />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Image Counts M/V/D */}
                      <td className="px-2 py-2.5 font-mono text-xs whitespace-nowrap">
                        <span className="font-semibold text-ink">
                          M {p.imageCounts.main}
                        </span>{" "}
                        ·{" "}
                        <span className="text-muted">
                          V {p.imageCounts.variation}
                        </span>{" "}
                        ·{" "}
                        <span className="text-muted">
                          D {p.imageCounts.description}
                        </span>
                      </td>

                      {/* Copy Status */}
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        {renderCopyStatusBadge(p.id)}
                      </td>

                      {/* Scene Status */}
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        <span className="chip border bg-bg-2 whitespace-nowrap">
                          {p.edited_photos_ready ? "Ready" : "0 / 4"}
                        </span>
                      </td>

                      {/* Quotation Price */}
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        {editingPriceId === p.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={priceInput}
                              onChange={(e) => setPriceInput(e.target.value)}
                              className="w-20 rounded border border-line px-1.5 py-0.5 text-xs font-mono"
                              placeholder="$0.00"
                              autoFocus
                            />
                            <button
                              onClick={() => handleSavePrice(p.id)}
                              className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold text-bg"
                            >
                              ✓
                            </button>
                            <button
                              onClick={() => setEditingPriceId(null)}
                              className="text-xs text-muted"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setEditingPriceId(p.id);
                              setPriceInput(p.quotation_price || "");
                            }}
                            className="whitespace-nowrap font-mono text-xs font-semibold text-accent-text hover:underline"
                          >
                            {p.quotation_price || "+ Add Price"}
                          </button>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="px-2 py-2.5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailsProductId(p.id)}
                            className="btn-secondary min-h-[30px] whitespace-nowrap px-2 py-1 text-xs"
                            title="Inspect scraped details"
                          >
                            <Eye size={13} />
                            <span>Details</span>
                          </button>

                          <Link
                            href={`/studio/${p.id}`}
                            className="btn-secondary min-h-[30px] whitespace-nowrap px-2 py-1 text-xs"
                            title="Open in Studio"
                          >
                            Studio
                          </Link>

                          <button
                            onClick={() => handleToggleTrash(p)}
                            className="btn-secondary min-h-[30px] shrink-0 p-1.5 text-muted hover:text-danger-fg"
                            title={isTrashed ? "Restore" : "Move to Trash"}
                          >
                            {isTrashed ? (
                              <RotateCcw size={14} />
                            ) : (
                              <Trash2 size={14} />
                            )}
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
      </div>

      {detailsProductId && (
        <ScrapedDetailsModal
          isOpen={Boolean(detailsProductId)}
          onClose={() => setDetailsProductId(null)}
          workspaceId={workspaceId}
          productId={detailsProductId}
          initialTitle={
            initialProducts.find((p) => p.id === detailsProductId)?.title
          }
        />
      )}

      {flowModalProductId && (
        <CopywriterFlowModal
          isOpen={Boolean(flowModalProductId)}
          onClose={() => setFlowModalProductId(null)}
          workspaceId={workspaceId}
          job={copyStatusMap[flowModalProductId]?.latestJob ?? null}
          copywritingMode={copywritingMode}
          onJobUpdated={(updatedJob) => {
            setCopyStatusMap((prev) => {
              const existing = prev[updatedJob.product_id] || {
                latestDraft: null,
                latestJob: null,
              };
              return {
                ...prev,
                [updatedJob.product_id]: {
                  ...existing,
                  latestJob: updatedJob,
                },
              };
            });
            startTransition(() => {
              router.refresh();
            });
          }}
        />
      )}
    </div>
  );
}
