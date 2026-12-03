"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Plus,
  Zap,
  Trash2,
  RotateCcw,
  Search,
  ExternalLink,
  CheckSquare,
  Square,
  Loader2,
  Eye,
  AlertTriangle,
  Ban,
  X,
  Layers,
  Download,
  Sparkles,
  MoreHorizontal,
  BookOpen,
} from "lucide-react";
import type { ProductWithDetails } from "@/services/ingest-service";
import type { JobRecord } from "@/services/copywriting-service";
import { ScrapedDetailsModal } from "@/components/scraped-details-modal";
import { CopywriterFlowModal } from "@/components/studio/copywriter-flow-modal";
import { BatchQueueModal } from "@/components/studio/batch-queue-modal";
import { OneShotGuide } from "@/components/one-shot-guide";
import { parseQueueStateMessage } from "@/lib/harvest-queue-bridge";
import { SupplierImage } from "@/components/supplier-image";
import { runCloudAutoBuildForProduct } from "@/lib/cloud-auto-build";
import { useLeaveWarning } from "@/hooks/use-leave-warning";
import { buildRetryRequest } from "@/lib/job-retry";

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
  cloudCreditsPerProduct = 0,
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
  /** Server-computed Cloud batch estimate per product (copy + planning + one render per scene slot). */
  cloudCreditsPerProduct?: number;
  copywritingMode?: "cli_queue" | "direct_api";
  copyStatusMap?: Record<string, ProductCopyStatus>;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeStatus, setActiveStatus] = useState(currentStatus);
  const [search, setSearch] = useState(initialSearch);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchMode, setBatchMode] = useState<"cloud" | "flow">(
    scenesEnabled && copywritingMode === "direct_api" ? "cloud" : "flow"
  );
  const [guideOpen, setGuideOpen] = useState(true);
  const cloudModeTabRef = useRef<HTMLButtonElement>(null);
  const flowModeTabRef = useRef<HTMLButtonElement>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceInput, setPriceInput] = useState("");
  const [detailsProductId, setDetailsProductId] = useState<string | null>(null);
  const [copyStatusMap, setCopyStatusMap] = useState<
    Record<string, ProductCopyStatus>
  >(initialCopyStatusMap);
  const [jobs, setJobs] = useState<JobRecord[]>(() =>
    Object.values(initialCopyStatusMap)
      .map((s) => s.latestJob)
      .filter((j): j is JobRecord => Boolean(j))
  );
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [openedFromBatch, setOpenedFromBatch] = useState(false);
  const [flowModalProductId, setFlowModalProductId] = useState<string | null>(
    null
  );
  const prevActiveJobIdsRef = useRef<Set<string>>(new Set());
  const lastRefreshAtRef = useRef<number>(0);
  const lastCompletedCountRef = useRef<number | null>(null);

  useEffect(() => {
    const triggerSilentRefresh = (force = false) => {
      const now = Date.now();
      if (!force && now - lastRefreshAtRef.current < 1500) return;
      lastRefreshAtRef.current = now;
      startTransition(() => {
        router.refresh();
      });
    };

    // Bypass Next.js client Router Cache when navigating from Harvest or Studio
    triggerSilentRefresh(true);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        triggerSilentRefresh();
      }
    };
    const handleFocus = () => {
      triggerSilentRefresh();
    };
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const state = parseQueueStateMessage(event.data);
      if (!state) return;
      const completedCount = state.items.filter(
        (item) => item.status === "completed"
      ).length;
      if (lastCompletedCountRef.current === null) {
        lastCompletedCountRef.current = completedCount;
        return;
      }
      if (completedCount > lastCompletedCountRef.current) {
        lastCompletedCountRef.current = completedCount;
        triggerSilentRefresh();
      } else {
        lastCompletedCountRef.current = completedCount;
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("message", handleMessage);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("message", handleMessage);
    };
  }, [router]);

  useEffect(() => {
    setActiveStatus(currentStatus);
  }, [currentStatus]);

  useEffect(() => {
    setBatchMode(
      scenesEnabled && copywritingMode === "direct_api" ? "cloud" : "flow"
    );
  }, [copywritingMode, scenesEnabled]);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("els:oneshot-guide-dismissed:v1") === "1") {
        setGuideOpen(false);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function setGuideVisibility(next: boolean) {
    setGuideOpen(next);
    try {
      if (next) {
        window.localStorage.removeItem("els:oneshot-guide-dismissed:v1");
      } else {
        window.localStorage.setItem("els:oneshot-guide-dismissed:v1", "1");
      }
    } catch {
      // ignore storage errors
    }
  }

  function handleBatchModeKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    let nextMode: "cloud" | "flow" | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      nextMode = batchMode === "cloud" ? "flow" : "cloud";
    } else if (e.key === "Home") {
      nextMode = "cloud";
    } else if (e.key === "End") {
      nextMode = "flow";
    }
    if (!nextMode) return;
    e.preventDefault();
    setBatchMode(nextMode);
    if (nextMode === "cloud") {
      cloudModeTabRef.current?.focus();
    } else {
      flowModeTabRef.current?.focus();
    }
  }

  useEffect(() => {
    setCopyStatusMap(initialCopyStatusMap);
    const initialJobs = Object.values(initialCopyStatusMap)
      .map((s) => s.latestJob)
      .filter((j): j is JobRecord => Boolean(j));
    if (initialJobs.length > 0) {
      setJobs((prev) => (prev.length === 0 ? initialJobs : prev));
    }
  }, [initialCopyStatusMap]);

  const livePipelineCounts = useMemo(() => {
    const counts: Record<string, number> = {
      draft: 0,
      approved: 0,
      published: 0,
      archived: 0,
      rejected: 0,
      trashed: 0,
    };
    for (const p of initialProducts) {
      if (p.trashed_at) {
        counts.trashed++;
      } else if (p.status in counts) {
        counts[p.status]++;
      }
    }
    return counts;
  }, [initialProducts]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return initialProducts.filter((p) => {
      if (activeStatus === "trashed") {
        if (!p.trashed_at) return false;
      } else {
        if (p.trashed_at) return false;
        if (activeStatus && activeStatus !== "all" && activeStatus !== "active") {
          if (p.status !== activeStatus) return false;
        }
      }
      if (!q) return true;
      return (
        (p.title || "").toLowerCase().includes(q) ||
        (p.source_key || "").toLowerCase().includes(q) ||
        (p.source_url || "").toLowerCase().includes(q) ||
        (p.itemNumberFormatted || "").toLowerCase().includes(q)
      );
    });
  }, [initialProducts, activeStatus, search]);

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
      const fetchedJobs: JobRecord[] = Array.isArray(data.jobs) ? data.jobs : [];
      setJobs(fetchedJobs);

      const latestByProduct = new Map<string, JobRecord>();
      for (const job of fetchedJobs) {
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

  const totalProducts = Object.values(livePipelineCounts).reduce((a, b) => a + b, 0);

  const pipelineStages: PipelineStat[] = [
    {
      label: "All",
      statusKey: "all",
      count: totalProducts,
      bg: "var(--ink)",
      btnBg: activeStatus === "all" ? "var(--bg-2)" : "var(--card)",
      btnBorder: activeStatus === "all" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Draft",
      statusKey: "draft",
      count: livePipelineCounts.draft || 0,
      bg: "#A8A29E",
      btnBg: activeStatus === "draft" ? "var(--bg-2)" : "var(--card)",
      btnBorder: activeStatus === "draft" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Approved",
      statusKey: "approved",
      count: livePipelineCounts.approved || 0,
      bg: "var(--ok-bg)",
      btnBg: activeStatus === "approved" ? "var(--bg-2)" : "var(--card)",
      btnBorder: activeStatus === "approved" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Published",
      statusKey: "published",
      count: livePipelineCounts.published || 0,
      bg: "var(--accent)",
      btnBg: activeStatus === "published" ? "var(--bg-2)" : "var(--card)",
      btnBorder: activeStatus === "published" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Trash",
      statusKey: "trashed",
      count: livePipelineCounts.trashed || 0,
      bg: "var(--danger-bg)",
      btnBg: activeStatus === "trashed" ? "var(--bg-2)" : "var(--card)",
      btnBorder: activeStatus === "trashed" ? "var(--line)" : "var(--hair)",
    },
  ];

  function handleFilter(statusKey: string) {
    setActiveStatus(statusKey);
    setSelectedIds([]);
    const url = new URL(window.location.href);
    if (statusKey === "all") url.searchParams.delete("status");
    else url.searchParams.set("status", statusKey);
    window.history.replaceState(null, "", url.pathname + url.search);
  }

  function syncSearchUrl(nextSearch: string) {
    const url = new URL(window.location.href);
    if (nextSearch.trim()) url.searchParams.set("search", nextSearch.trim());
    else url.searchParams.delete("search");
    window.history.replaceState(null, "", url.pathname + url.search);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    syncSearchUrl(search);
  }

  function toggleSelectAll() {
    if (selectedIds.length === filteredProducts.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredProducts.map((p) => p.id));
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
  const [isBatchQueueingI2I, setIsBatchQueueingI2I] = useState(false);
  const [isCloudAutoBuilding, setIsCloudAutoBuilding] = useState(false);
  useLeaveWarning(isCloudAutoBuilding);
  const [isDownloadingBatchZip, setIsDownloadingBatchZip] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [batchMessage, setBatchMessage] = useState<string | null>(null);

  const hasBuiltRecords =
    jobs.length > 0 ||
    Object.values(copyStatusMap).some(
      (s) => Boolean(s.latestDraft) || Boolean(s.latestJob)
    );

  async function handleResetBuilt() {
    const scopeLabel =
      selectedIds.length > 0
        ? `${selectedIds.length} selected product(s)`
        : "all products in the active shop";

    const confirmed = window.confirm(
      `Reset built drafts/versions, jobs, and scenes for ${scopeLabel}? Scraped products and supplier photos will be preserved.`
    );
    if (!confirmed) return;

    setIsResetting(true);
    setBatchMessage(null);

    try {
      const targetIds = selectedIds.length > 0 ? selectedIds : undefined;
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/reset`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productIds: targetIds,
            shopProfileId,
          }),
        }
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBatchMessage(data.error || "Failed to reset built records.");
        return;
      }

      if (targetIds && targetIds.length > 0) {
        const targetSet = new Set(targetIds);
        setJobs((prev) => prev.filter((j) => !targetSet.has(j.product_id)));
        setCopyStatusMap((prev) => {
          const next = { ...prev };
          for (const id of targetIds) {
            delete next[id];
          }
          return next;
        });
      } else {
        setJobs([]);
        setCopyStatusMap({});
      }

      setSelectedIds([]);
      setBatchMessage(
        `Reset ${data.resetProductCount ?? 0} product(s): removed ${data.deletedDrafts ?? 0} draft(s), ${data.deletedJobs ?? 0} job(s), ${data.deletedScenes ?? 0} scene(s).`
      );
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Reset built failed:", err);
      setBatchMessage("Failed to reset built records.");
    } finally {
      setIsResetting(false);
    }
  }

  const ungeneratedProducts = filteredProducts.filter((p) => {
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
      if (successful > 0) {
        setBatchModalOpen(true);
      }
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

  async function handleBatchGenerateCopyAndPrompts() {
    const targetProductIds =
      selectedIds.length > 0
        ? selectedIds
        : ungeneratedProducts.map((p) => p.id);

    if (targetProductIds.length === 0) return;

    setIsBatchQueueingI2I(true);
    setBatchMessage(null);

    try {
      const results = await Promise.allSettled(
        targetProductIds.flatMap((productId) => [
          fetch(`/api/workspaces/${workspaceId}/jobs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              productId,
              kind: "copywriting.create",
            }),
          }),
          fetch(
            `/api/workspaces/${workspaceId}/products/${productId}/scene-prompts`,
            { method: "POST" }
          ),
        ])
      );

      const successful = results.filter(
        (r) => r.status === "fulfilled" && (r.value as Response).ok
      ).length;

      setBatchMessage(
        `Queued ${successful} Copy + I2I Prompt ($0 CLI) job(s) across ${targetProductIds.length} product(s).`
      );
      setSelectedIds([]);
      await pollJobs();
      if (successful > 0) {
        setBatchModalOpen(true);
      }
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Batch Copy + I2I failed:", err);
      setBatchMessage("Failed to enqueue Copy + I2I jobs.");
    } finally {
      setIsBatchQueueingI2I(false);
    }
  }

  async function handleBatchDownloadFlowZip() {
    if (selectedIds.length === 0) return;
    setIsDownloadingBatchZip(true);
    setBatchMessage(null);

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
    } catch (err) {
      setBatchMessage(
        err instanceof Error ? err.message : "Failed to download Flow ZIP."
      );
    } finally {
      setIsDownloadingBatchZip(false);
    }
  }

  async function handleBatchCloudAutoBuild() {
    const targetProductIds =
      selectedIds.length > 0
        ? selectedIds
        : ungeneratedProducts.map((p) => p.id);

    if (targetProductIds.length === 0) return;

    setIsCloudAutoBuilding(true);
    setBatchMessage(
      `Starting Cloud Auto-Build for ${targetProductIds.length} product(s)...`
    );

    let builtCount = 0;
    let totalVariants = 0;
    let totalFailedImages = 0;

    try {
      for (let i = 0; i < targetProductIds.length; i += 1) {
        const productId = targetProductIds[i];
        const prod = initialProducts.find((p) => p.id === productId);
        const label = prod?.itemNumberFormatted || `#${i + 1}`;

        const res = await runCloudAutoBuildForProduct({
          workspaceId,
          productId,
          onProgress: (p) => {
            setBatchMessage(
              `Auto-building ${label} (${i + 1}/${targetProductIds.length}): ${p.message}`
            );
          },
        });
        builtCount += 1;
        totalVariants += res.variants.length;
        totalFailedImages += res.failedCount;
        startTransition(() => {
          router.refresh();
        });
      }

      setSelectedIds([]);
      setBatchMessage(
        `Cloud Auto-Build finished: ${builtCount} listing(s), ${totalVariants} clean image(s) saved${
          totalFailedImages > 0 ? ` (${totalFailedImages} failed)` : ""
        }.`
      );
    } catch (err) {
      setBatchMessage(
        err instanceof Error
          ? `Cloud Auto-Build stopped after ${builtCount} listing(s): ${err.message}`
          : "Cloud Auto-Build failed."
      );
    } finally {
      setIsCloudAutoBuilding(false);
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
  const estimatedCredits = selectedCount * cloudCreditsPerProduct;

  const copyJobsByProduct = new Map<string, JobRecord>();
  for (const job of jobs) {
    if (
      job.kind !== "copywriting.create" &&
      job.kind !== "copywriting.tweak"
    ) {
      continue;
    }
    const existing = copyJobsByProduct.get(job.product_id);
    if (
      !existing ||
      new Date(job.created_at).getTime() >
        new Date(existing.created_at).getTime()
    ) {
      copyJobsByProduct.set(job.product_id, job);
    }
  }
  const batchTotalCount = copyJobsByProduct.size;
  const batchActiveCount = Array.from(copyJobsByProduct.values()).filter(
    (j) => j.status === "queued" || j.status === "processing"
  ).length;

  // Retry a failed job from the batch queue by enqueueing a fresh copy of it.
  async function handleRetryJob(job: JobRecord) {
    const retry = buildRetryRequest(workspaceId, job);
    const res = await fetch(retry.url, retry.init);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setBatchMessage(`Retry failed: ${data.error || res.statusText}`);
      return;
    }
    await pollJobs();
  }

  async function handleCancelJob(jobId: string) {
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/jobs/${jobId}/cancel`,
        { method: "POST" }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data.job) {
        const updatedJob: JobRecord = data.job;
        setJobs((prev) =>
          prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
        );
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
      }
    } catch (err) {
      console.error("Failed to cancel job:", err);
    }
  }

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
          <button
            type="button"
            data-testid="catalog-oneshot-guide-toggle"
            aria-expanded={guideOpen}
            onClick={() => setGuideVisibility(!guideOpen)}
            className={`btn-secondary flex items-center gap-2 whitespace-nowrap ${
              guideOpen ? "bg-accent-soft text-ink" : ""
            }`}
            title="Show or hide the 4-step One-Shot workflow guide"
          >
            <BookOpen size={16} aria-hidden="true" />
            <span>How to One-Shot</span>
          </button>

          <button
            type="button"
            onClick={() => setBatchModalOpen(true)}
            className="btn-secondary flex items-center gap-2 whitespace-nowrap"
            title="Inspect overall batch copywriting queue progress"
          >
            <Layers size={16} />
            <span>Queue</span>
            {batchTotalCount > 0 && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold whitespace-nowrap ${
                  batchActiveCount > 0
                    ? "bg-accent text-accent-on"
                    : "bg-bg-2 text-ink border border-line"
                }`}
              >
                {batchActiveCount}/{batchTotalCount}
              </span>
            )}
          </button>

          <Link
            href="/harvest"
            className="btn-primary flex items-center gap-2 whitespace-nowrap"
          >
            <Plus size={16} />
            <span>Add Products</span>
          </Link>
        </div>
      </div>

      {guideOpen && (
        <OneShotGuide
          surface="catalog"
          defaultMode={batchMode}
          scenesEnabled={scenesEnabled}
          onModeChange={(nextMode) => {
            if (nextMode === "cloud" && !scenesEnabled) return;
            setBatchMode(nextMode);
          }}
          onDismiss={() => setGuideVisibility(false)}
        />
      )}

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

      {/* Status Filter Strip */}
      <div
        className="flex flex-wrap items-center gap-2"
        role="tablist"
        aria-label="Filter products by status"
      >
        {pipelineStages.map((stage) => {
          const isActive = activeStatus === stage.statusKey;
          return (
            <button
              key={stage.statusKey}
              type="button"
              onClick={() => handleFilter(stage.statusKey)}
              className={`inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-control border-2 px-3 py-1.5 text-xs font-semibold transition ${
                isActive
                  ? "border-line bg-accent text-accent-on shadow-hard-xs"
                  : "border-hair bg-card text-ink hover:border-line hover:bg-bg-2"
              }`}
            >
              <span
                className="h-2 w-2 rounded-full border border-line"
                style={{ background: stage.bg }}
              />
              <span>
                {stage.label} ({stage.count})
              </span>
            </button>
          );
        })}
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
              onChange={(e) => {
                const next = e.target.value;
                setSearch(next);
                syncSearchUrl(next);
              }}
              placeholder="Search item #, title, supplier link..."
              className="input pl-9"
            />
          </div>
          <button type="submit" className="btn-secondary min-h-[44px] whitespace-nowrap">
            Search
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <span className="whitespace-nowrap text-xs text-muted">
            Showing {filteredProducts.length} items
          </span>
        </div>
      </div>

      {/* Unified One-Shot & Batch Toolbar (always visible when products exist) */}
      {filteredProducts.length > 0 && (() => {
        const targetCount =
          selectedCount > 0 ? selectedCount : ungeneratedProducts.length;
        const estimatedOneShotCredits =
          targetCount * cloudCreditsPerProduct;

        return (
          <div
            data-testid="catalog-oneshot-toolbar"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border-2 border-line bg-ink px-4 py-3 text-bg shadow-hard-sm"
          >
            <div className="flex flex-wrap items-center gap-3">
              {scenesEnabled && (
                <div
                  role="tablist"
                  aria-label="Batch workflow mode"
                  onKeyDown={handleBatchModeKeyDown}
                  className="inline-flex rounded-control border border-bg/30 bg-bg/10 p-0.5"
                >
                  <button
                    ref={cloudModeTabRef}
                    type="button"
                    role="tab"
                    aria-selected={batchMode === "cloud"}
                    onClick={() => setBatchMode("cloud")}
                    className={`relative inline-flex items-center gap-1.5 rounded-[7px] px-2.5 py-1 font-display text-xs font-bold whitespace-nowrap transition cursor-pointer after:pointer-events-none after:absolute after:inset-x-2 after:bottom-0.5 after:border-b-2 ${
                      batchMode === "cloud"
                        ? "bg-accent text-accent-on after:border-current"
                        : "text-bg/80 hover:text-bg after:border-transparent"
                    }`}
                  >
                    <Zap size={12} aria-hidden="true" />
                    <span>Cloud</span>
                  </button>
                  <button
                    ref={flowModeTabRef}
                    type="button"
                    role="tab"
                    aria-selected={batchMode === "flow"}
                    onClick={() => setBatchMode("flow")}
                    className={`relative inline-flex items-center gap-1.5 rounded-[7px] px-2.5 py-1 font-display text-xs font-bold whitespace-nowrap transition cursor-pointer after:pointer-events-none after:absolute after:inset-x-2 after:bottom-0.5 after:border-b-2 ${
                      batchMode === "flow"
                        ? "bg-accent text-accent-on after:border-current"
                        : "text-bg/80 hover:text-bg after:border-transparent"
                    }`}
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    <span>$0 Flow</span>
                  </button>
                </div>
              )}

              {selectedCount > 0 ? (
                <>
                  <span className="font-mono text-xs font-bold">
                    {selectedCount} selected
                    {batchMode === "cloud" && scenesEnabled && billingEnabled
                      ? ` · ~${estimatedCredits} cr`
                      : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIds([]);
                      setMoreMenuOpen(false);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-bg/80 hover:text-bg cursor-pointer"
                  >
                    <X size={13} aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                </>
              ) : ungeneratedProducts.length > 0 ? (
                <>
                  <span className="font-mono text-xs font-bold">
                    {ungeneratedProducts.length} ready to one-shot
                    {batchMode === "cloud" && scenesEnabled && billingEnabled
                      ? ` · ~${estimatedOneShotCredits} cr`
                      : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIds(ungeneratedProducts.map((p) => p.id))
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-bg/80 underline hover:text-bg cursor-pointer"
                  >
                    <CheckSquare size={13} aria-hidden="true" />
                    <span>Select {ungeneratedProducts.length} unbuilt</span>
                  </button>
                </>
              ) : (
                <>
                  <span className="font-mono text-xs font-bold">
                    All {filteredProducts.length} built — tick rows to re-run or
                    export
                  </span>
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-bg/80 underline hover:text-bg cursor-pointer"
                  >
                    <CheckSquare size={13} aria-hidden="true" />
                    <span>Select all ({filteredProducts.length})</span>
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {batchMode === "cloud" && scenesEnabled ? (
                <button
                  type="button"
                  onClick={handleBatchCloudAutoBuild}
                  disabled={isCloudAutoBuilding || targetCount === 0}
                  className="btn-primary min-h-[36px] px-3.5 text-xs"
                >
                  {isCloudAutoBuilding ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Zap size={14} aria-hidden="true" />
                  )}
                  <span>
                    {selectedCount > 0
                      ? "Auto-Build (Cloud)"
                      : ungeneratedProducts.length > 0
                        ? `One-Shot ${ungeneratedProducts.length} Unbuilt (Cloud)`
                        : "All Built (Tick Rows)"}
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleBatchGenerateCopyAndPrompts}
                    disabled={isBatchQueueingI2I || targetCount === 0}
                    className="btn-primary min-h-[36px] px-3.5 text-xs"
                  >
                    {isBatchQueueingI2I ? (
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles size={14} aria-hidden="true" />
                    )}
                    <span>
                      {selectedCount > 0
                        ? "Copy + I2I ($0)"
                        : ungeneratedProducts.length > 0
                          ? `One-Shot ${ungeneratedProducts.length} Unbuilt ($0)`
                          : "All Built (Tick Rows)"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBatchDownloadFlowZip}
                    disabled={isDownloadingBatchZip || selectedCount === 0}
                    title="Select rows with generated I2I prompts to download Flow ZIP"
                    className="btn-secondary min-h-[36px] px-3 text-xs"
                  >
                    {isDownloadingBatchZip ? (
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Download size={14} aria-hidden="true" />
                    )}
                    <span>
                      {selectedCount > 0
                        ? `Flow ZIP (${selectedCount})`
                        : "Flow ZIP (Select rows)"}
                    </span>
                  </button>
                </>
              )}

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen((prev) => !prev)}
                  aria-expanded={moreMenuOpen}
                  aria-label="More batch actions"
                  className="btn-secondary min-h-[36px] px-2.5 text-xs"
                >
                  <MoreHorizontal size={15} aria-hidden="true" />
                </button>
                {moreMenuOpen && (
                  <div className="absolute right-0 top-full z-30 mt-2 w-48 rounded-card border-2 border-line bg-card p-1.5 text-ink shadow-hard-md">
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleResetBuilt();
                      }}
                      disabled={isResetting || (!hasBuiltRecords && selectedCount === 0)}
                      className="flex w-full items-center gap-2 rounded-control px-2.5 py-2 text-left text-xs font-semibold hover:bg-bg-2 disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>Reset Built</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Product Catalog: Compact Card List (< xl) & Desktop Table (xl+) */}
      <div className="card overflow-hidden">
        {/* Compact Card List (< 1280px) */}
        <div className="xl:hidden">
          {filteredProducts.length > 0 && (
            <div className="flex items-center justify-between border-b-2 border-line bg-bg-2 px-3.5 py-2.5 text-xs font-semibold text-muted">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="flex cursor-pointer items-center gap-2 text-ink"
              >
                {selectedIds.length === filteredProducts.length ? (
                  <CheckSquare size={16} />
                ) : (
                  <Square size={16} />
                )}
                <span>Select all ({filteredProducts.length})</span>
              </button>
              {selectedCount > 0 && (
                <span className="font-mono text-xs font-bold text-ink">
                  {selectedCount} selected
                </span>
              )}
            </div>
          )}

          {filteredProducts.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted">
              No products found. Paste AliExpress URLs or drop raw supplier
              photos to begin.
            </div>
          ) : (
            <div className="divide-y divide-hair">
              {filteredProducts.map((p) => {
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
                          <SupplierImage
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
                            {p.source_url && (
                              <a
                                href={p.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] text-muted hover:underline"
                                title="Open supplier link"
                              >
                                <ExternalLink size={11} />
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
                        {(() => {
                          const totalPhotos =
                            p.imageCounts.main +
                            p.imageCounts.variation +
                            p.imageCounts.description;
                          return `${totalPhotos} ${totalPhotos === 1 ? "photo" : "photos"}`;
                        })()}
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
                    {selectedIds.length === filteredProducts.length &&
                    filteredProducts.length > 0 ? (
                      <CheckSquare size={16} />
                    ) : (
                      <Square size={16} />
                    )}
                  </button>
                </th>
                <th className="px-2 py-2.5 font-mono whitespace-nowrap">#ITEM</th>
                <th className="px-2 py-2.5 min-w-0">PRODUCT / SOURCE</th>
                <th className="px-2 py-2.5 font-mono whitespace-nowrap">PHOTOS</th>
                <th className="px-2 py-2.5 whitespace-nowrap">COPY</th>
                <th className="px-2 py-2.5 whitespace-nowrap">SCENES</th>
                <th className="px-2 py-2.5 whitespace-nowrap">QUOTATION</th>
                <th className="px-2 py-2.5 text-right whitespace-nowrap">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-12 text-center text-muted">
                    No products found. Paste AliExpress URLs or drop raw supplier
                    photos to begin.
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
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
                            <SupplierImage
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
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-semibold text-ink max-w-[200px] 2xl:max-w-[360px]">
                                {p.title || "Untitled Product"}
                              </span>
                              {p.source_url && (
                                <a
                                  href={p.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="shrink-0 text-muted hover:text-ink"
                                  title="Open supplier link"
                                >
                                  <ExternalLink size={12} />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Total Photo Count */}
                      <td className="px-2 py-2.5 font-mono text-xs text-muted whitespace-nowrap">
                        {(() => {
                          const totalPhotos =
                            p.imageCounts.main +
                            p.imageCounts.variation +
                            p.imageCounts.description;
                          return `${totalPhotos} ${totalPhotos === 1 ? "photo" : "photos"}`;
                        })()}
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
          onClose={() => {
            setFlowModalProductId(null);
            setOpenedFromBatch(false);
          }}
          onBackToBatch={
            openedFromBatch
              ? () => {
                  setFlowModalProductId(null);
                  setOpenedFromBatch(false);
                  setBatchModalOpen(true);
                }
              : undefined
          }
          workspaceId={workspaceId}
          job={copyStatusMap[flowModalProductId]?.latestJob ?? null}
          copywritingMode={copywritingMode}
          onJobUpdated={(updatedJob) => {
            setJobs((prev) =>
              prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
            );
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

      <BatchQueueModal
        open={batchModalOpen}
        onClose={() => setBatchModalOpen(false)}
        jobs={jobs}
        products={initialProducts}
        onInspectProduct={(productId) => {
          setBatchModalOpen(false);
          setOpenedFromBatch(true);
          setFlowModalProductId(productId);
        }}
        onCancelJob={handleCancelJob}
        onRetryJob={handleRetryJob}
      />
    </div>
  );
}
