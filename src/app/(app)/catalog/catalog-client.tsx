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
  Check,
  Wand2,
  Upload,
  Archive,
  Copy,
  LayoutGrid,
  List,
  ChevronDown,
} from "lucide-react";
import type { ProductWithDetails } from "@/services/ingest-service";
import type { JobRecord } from "@/services/copywriting-service";
import { setActiveShop } from "../actions";
import {
  CopyToShopModal,
  CopyToShopSummaryBanner,
  type CopyToShopProfileOption,
  type CopyToShopSummary,
} from "@/components/copy-to-shop-modal";
import { formatAlsoInBadge } from "@/services/product-lineage-service";
import { ScrapedDetailsModal } from "@/components/scraped-details-modal";
import { CopywriterFlowModal } from "@/components/studio/copywriter-flow-modal";
import {
  BatchQueueModal,
  type CloudAutoBuildItemState,
} from "@/components/studio/batch-queue-modal";
import { BatchSceneUploadModal } from "@/components/studio/batch-scene-upload-modal";
import { SelectCheckbox, selectAllState } from "@/components/select-checkbox";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CatalogActivityToast, useActivityToast } from "@/components/activity-toast";
import { OneShotGuide, type OneShotMode } from "@/components/one-shot-guide";
import { parseQueueStateMessage } from "@/lib/harvest-queue-bridge";
import { SupplierImage } from "@/components/supplier-image";
import {
  runCloudAutoBuildForProduct,
  type CloudAutoBuildProgress,
} from "@/lib/cloud-auto-build";
import { useLeaveWarning } from "@/hooks/use-leave-warning";
import { useWorkerPresence } from "@/hooks/use-worker-presence";
import { isQueuedWithoutWorker } from "@/lib/worker-presence";
import { WorkerNudge } from "@/components/studio/worker-presence-badge";
import { buildRetryRequest } from "@/lib/job-retry";
import { resyncSheetRow, sheetResyncToast } from "@/lib/sheets-resync-client";
import { runPool } from "@/lib/run-pool";
import { TRASH_RETENTION_DAYS } from "@/lib/trash-retention";
import { ensureOk, summarizeBatch } from "@/lib/batch-summary";
import { LISTING_EXPORT_MAX_ROWS, listingExportToast } from "@/lib/export/listing-export";
import {
  formatAutoPriceBadge,
  formatPricingRuleSummary,
  formatSellPriceDisplay,
  resolveListingPrice,
  type PricingRounding,
} from "@/lib/domain/pricing";
import {
  isProductListed,
  planBulkListedUpdates,
  resolveListedToggleStatus,
} from "@/lib/domain/listed-status";

/** Batch actions send at most this many requests at once. */
const BATCH_CONCURRENCY = 3;

export interface ProductCopyStatus {
  latestDraft: { version: number; review_status: string } | null;
  hasApprovedDraft?: boolean;
  latestJob: JobRecord | null;
}

function productHasApprovedDraft(
  entry: ProductCopyStatus | undefined
): boolean {
  return (
    entry?.hasApprovedDraft ?? entry?.latestDraft?.review_status === "approved"
  );
}

export interface ProductSceneStatus {
  hasPromptPack: boolean;
  sceneCount: number;
}

function resolveDefaultBatchMode(
  copywritingMode: "cli_queue" | "direct_api",
  scenesEnabled: boolean,
  cloudCopyEnabled: boolean
): OneShotMode {
  if (copywritingMode === "direct_api") {
    if (scenesEnabled) return "cloud";
    if (cloudCopyEnabled) return "cloud-prompts";
  }
  return "flow";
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
  shopProfiles = [],
  activeShopPricing = { markupMultiplier: null, rounding: "none" },
  nextItemNumber,
  products: initialProducts,
  pipelineCounts,
  currentStatus,
  initialSearch,
  billingEnabled = false,
  scenesEnabled = true,
  cloudCopyEnabled = true,
  creditBalance = 0,
  cloudCreditsPerProduct = 0,
  cloudPromptsCreditsPerProduct = 0,
  cloudCopyCreditsPerProduct = 0,
  cloudScenePromptCreditsPerProduct = 0,
  copywritingMode = "cli_queue",
  initialJobs: propInitialJobs,
  copyStatusMap: initialCopyStatusMap = {},
  sceneStatusMap: initialSceneStatusMap = {},
  siblingShopsByProduct = {},
}: {
  workspaceId: string;
  shopProfileId: string;
  shopProfiles?: CopyToShopProfileOption[];
  activeShopPricing?: { markupMultiplier: number | null; rounding: PricingRounding };
  nextItemNumber: number;
  products: ProductWithDetails[];
  pipelineCounts: Record<string, number>;
  currentStatus: string;
  initialSearch: string;
  billingEnabled?: boolean;
  scenesEnabled?: boolean;
  cloudCopyEnabled?: boolean;
  creditBalance?: number;
  /** Server-computed Cloud batch estimate per product (copy + planning + one render per scene slot). */
  cloudCreditsPerProduct?: number;
  /** Server-computed Cloud Copy + Scene Prompts estimate per product (no AI image rendering). */
  cloudPromptsCreditsPerProduct?: number;
  cloudCopyCreditsPerProduct?: number;
  cloudScenePromptCreditsPerProduct?: number;
  copywritingMode?: "cli_queue" | "direct_api";
  initialJobs?: JobRecord[];
  copyStatusMap?: Record<string, ProductCopyStatus>;
  sceneStatusMap?: Record<string, ProductSceneStatus>;
  siblingShopsByProduct?: Record<string, string[]>;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [products, setProducts] = useState<ProductWithDetails[]>(initialProducts);
  const [pendingTrashIds, setPendingTrashIds] = useState<Set<string>>(
    () => new Set()
  );
  const [pendingListedIds, setPendingListedIds] = useState<Set<string>>(
    () => new Set()
  );
  const [isBulkUpdatingListed, setIsBulkUpdatingListed] = useState(false);
  const [isBulkTrashing, setIsBulkTrashing] = useState(false);
  const [activeStatus, setActiveStatus] = useState(currentStatus);
  const [search, setSearch] = useState(initialSearch);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchMode, setBatchMode] = useState<OneShotMode>(() =>
    resolveDefaultBatchMode(copywritingMode, scenesEnabled, cloudCopyEnabled)
  );
  const [guideOpen, setGuideOpen] = useState(true);
  const cloudModeTabRef = useRef<HTMLButtonElement>(null);
  const cloudPromptsModeTabRef = useRef<HTMLButtonElement>(null);
  const flowModeTabRef = useRef<HTMLButtonElement>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<
    | { kind: "trash" | "delete-forever"; product: ProductWithDetails }
    | { kind: "bulk-trash" | "bulk-delete-forever"; products: ProductWithDetails[] }
    | { kind: "reset"; scopeLabel: string }
    | null
  >(null);
  const [isDeletingForever, setIsDeletingForever] = useState(false);
  const [isClearingHistory, setIsClearingHistory] = useState(false);
  const [isCancellingAllQueued, setIsCancellingAllQueued] = useState(false);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceInput, setPriceInput] = useState("");
  const [editingSellPriceId, setEditingSellPriceId] = useState<string | null>(null);
  const [sellPriceInput, setSellPriceInput] = useState("");
  const [detailsProductId, setDetailsProductId] = useState<string | null>(null);
  const [copyStatusMap, setCopyStatusMap] = useState<
    Record<string, ProductCopyStatus>
  >(initialCopyStatusMap);
  const [sceneStatusMap, setSceneStatusMap] = useState<
    Record<string, ProductSceneStatus>
  >(initialSceneStatusMap);
  const [batchUploadModalOpen, setBatchUploadModalOpen] = useState(false);
  const [jobs, setJobs] = useState<JobRecord[]>(() => {
    if (propInitialJobs && propInitialJobs.length > 0) {
      return propInitialJobs;
    }
    return Object.values(initialCopyStatusMap)
      .map((s) => s.latestJob)
      .filter((j): j is JobRecord => Boolean(j));
  });
  const [cloudAutoBuildMap, setCloudAutoBuildMap] = useState<
    Record<string, CloudAutoBuildItemState>
  >({});
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [openedFromBatch, setOpenedFromBatch] = useState(false);
  const [flowModalProductId, setFlowModalProductId] = useState<string | null>(
    null
  );
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [copySummary, setCopySummary] = useState<CopyToShopSummary | null>(null);
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [generateMenuOpen, setGenerateMenuOpen] = useState(false);
  const generateMenuRef = useRef<HTMLDivElement>(null);
  const [isSwitchingShop, startShopSwitchTransition] = useTransition();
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
    if (!generateMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        generateMenuRef.current &&
        !generateMenuRef.current.contains(event.target as Node)
      ) {
        setGenerateMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGenerateMenuOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [generateMenuOpen]);

  useEffect(() => {
    setProducts(initialProducts);
  }, [initialProducts]);

  useEffect(() => {
    setActiveStatus(currentStatus);
  }, [currentStatus]);

  useEffect(() => {
    setCopySummary(null);
  }, [shopProfileId]);

  useEffect(() => {
    setBatchMode(
      resolveDefaultBatchMode(copywritingMode, scenesEnabled, cloudCopyEnabled)
    );
  }, [copywritingMode, scenesEnabled, cloudCopyEnabled]);

  const availableBatchModes = useMemo<OneShotMode[]>(() => {
    const modes: OneShotMode[] = [];
    if (scenesEnabled) modes.push("cloud");
    if (cloudCopyEnabled) modes.push("cloud-prompts");
    modes.push("flow");
    return modes;
  }, [scenesEnabled, cloudCopyEnabled]);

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
    if (availableBatchModes.length <= 1) return;
    const currentIndex = availableBatchModes.indexOf(batchMode);
    let nextMode: OneShotMode | null = null;
    if (e.key === "ArrowRight") {
      nextMode =
        availableBatchModes[(currentIndex + 1) % availableBatchModes.length];
    } else if (e.key === "ArrowLeft") {
      nextMode =
        availableBatchModes[
          (currentIndex - 1 + availableBatchModes.length) %
            availableBatchModes.length
        ];
    } else if (e.key === "Home") {
      nextMode = availableBatchModes[0];
    } else if (e.key === "End") {
      nextMode = availableBatchModes[availableBatchModes.length - 1];
    }
    if (!nextMode) return;
    e.preventDefault();
    setBatchMode(nextMode);
    const targetRef =
      nextMode === "cloud"
        ? cloudModeTabRef.current
        : nextMode === "cloud-prompts"
        ? cloudPromptsModeTabRef.current
        : flowModeTabRef.current;
    targetRef?.focus();
    targetRef?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  useEffect(() => {
    setCopyStatusMap(initialCopyStatusMap);
    setSceneStatusMap(initialSceneStatusMap);
    const serverJobs =
      propInitialJobs && propInitialJobs.length > 0
        ? propInitialJobs
        : Object.values(initialCopyStatusMap)
            .map((s) => s.latestJob)
            .filter((j): j is JobRecord => Boolean(j));
    if (serverJobs.length > 0) {
      setJobs((prev) => {
        if (prev.length === 0) return serverJobs;
        const merged = new Map<string, JobRecord>(
          prev.map((j) => [j.id, j])
        );
        for (const incoming of serverJobs) {
          const existing = merged.get(incoming.id);
          if (
            !existing ||
            new Date(incoming.updated_at).getTime() >=
              new Date(existing.updated_at).getTime()
          ) {
            merged.set(incoming.id, incoming);
          }
        }
        return Array.from(merged.values());
      });
    }
  }, [propInitialJobs, initialCopyStatusMap, initialSceneStatusMap]);

  const livePipelineCounts = useMemo(() => {
    const counts: Record<string, number> = {
      draft: 0,
      approved: 0,
      published: 0,
      archived: 0,
      rejected: 0,
      trashed: 0,
    };
    for (const p of products) {
      if (p.trashed_at) {
        counts.trashed++;
      } else if (p.status in counts) {
        counts[p.status]++;
      }
    }
    return counts;
  }, [products]);

  const isNeedsFlowImages = useCallback(
    (p: ProductWithDetails) => {
      if (p.trashed_at) return false;
      const status = sceneStatusMap[p.id];
      return Boolean(status?.hasPromptPack) && (status?.sceneCount ?? 0) === 0;
    },
    [sceneStatusMap]
  );

  const needsImagesProducts = useMemo(() => {
    return products
      .filter((p) => isNeedsFlowImages(p))
      .sort((a, b) => a.item_number - b.item_number);
  }, [products, isNeedsFlowImages]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (activeStatus === "trashed") {
        if (!p.trashed_at) return false;
      } else if (activeStatus === "needs_images") {
        if (!isNeedsFlowImages(p)) return false;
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
  }, [products, activeStatus, search, isNeedsFlowImages]);

  const hasActiveJobs = jobs.some(
    (j) => j.status === "queued" || j.status === "processing"
  );
  const hasQueuedJobs = jobs.some((j) => j.status === "queued");
  // Refreshes on each job poll while jobs are queued; no timer of its own.
  const workerPresence = useWorkerPresence(
    workspaceId,
    copywritingMode === "cli_queue",
    hasQueuedJobs ? jobs : "idle"
  );
  const showWorkerNudge = jobs.some((j) =>
    isQueuedWithoutWorker(j, workerPresence)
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
      const nextActiveIds = new Set<string>();
      let completedTransition = false;

      for (const job of fetchedJobs) {
        if (job.status === "queued" || job.status === "processing") {
          if (
            job.kind === "copywriting.create" ||
            job.kind === "copywriting.tweak" ||
            job.kind === "scene.prompts"
          ) {
            nextActiveIds.add(job.id);
          }
        } else if (
          job.status === "completed" &&
          prevActiveJobIdsRef.current.has(job.id)
        ) {
          completedTransition = true;
        }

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
    for (const job of jobs) {
      if (
        (job.kind === "copywriting.create" ||
          job.kind === "copywriting.tweak" ||
          job.kind === "scene.prompts") &&
        (job.status === "queued" || job.status === "processing")
      ) {
        activeIds.add(job.id);
      }
    }
    prevActiveJobIdsRef.current = activeIds;
  }, [jobs]);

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
      bg: "var(--muted)",
      btnBg: activeStatus === "draft" ? "var(--bg-2)" : "var(--card)",
      btnBorder: activeStatus === "draft" ? "var(--line)" : "var(--hair)",
    },
    {
      label: "Needs Images",
      statusKey: "needs_images",
      count: needsImagesProducts.length,
      bg: "var(--info-fg)",
      btnBg: activeStatus === "needs_images" ? "var(--bg-2)" : "var(--card)",
      btnBorder: activeStatus === "needs_images" ? "var(--line)" : "var(--hair)",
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

  function replaceUrl(url: URL) {
    window.history.replaceState(null, "", url.pathname + url.search);
    // Next drops a refresh that is still running when the URL changes. Run it again,
    // or the list can keep older data (a product just moved to Trash shows as live).
    // Wait for the URL change to finish: a refresh asked for in the same tick joins the dropped one.
    if (isPending) setTimeout(() => startTransition(() => router.refresh()));
  }

  function handleFilter(statusKey: string) {
    setActiveStatus(statusKey);
    setSelectedIds([]);
    const url = new URL(window.location.href);
    if (statusKey === "all") url.searchParams.delete("status");
    else url.searchParams.set("status", statusKey);
    replaceUrl(url);
  }

  function syncSearchUrl(nextSearch: string) {
    const url = new URL(window.location.href);
    if (nextSearch.trim()) url.searchParams.set("search", nextSearch.trim());
    else url.searchParams.delete("search");
    replaceUrl(url);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    syncSearchUrl(search);
  }

  const allSelected = selectAllState(
    filteredProducts.map((p) => p.id),
    selectedIds
  );

  function toggleSelectAll() {
    if (allSelected === true) {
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

  async function handleToggleTrash(product: ProductWithDetails, isUndo = false) {
    if (pendingTrashIds.has(product.id)) return;
    const wasTrashed = Boolean(product.trashed_at);
    const nextTrashed = !wasTrashed;
    const previousTrashedAt = product.trashed_at ?? null;
    const optimisticTrashedAt = nextTrashed ? new Date().toISOString() : null;

    setPendingTrashIds((prev) => {
      const next = new Set(prev);
      next.add(product.id);
      return next;
    });
    setProducts((prev) =>
      prev.map((item) =>
        item.id === product.id
          ? { ...item, trashed_at: optimisticTrashedAt }
          : item
      )
    );
    setSelectedIds((prev) => prev.filter((id) => id !== product.id));

    if (nextTrashed) {
      showToast({
        tone: "ok",
        title: `Moved ${product.itemNumberFormatted} to Trash`,
        detail: `You can restore it from the Trash tab for ${TRASH_RETENTION_DAYS} days.`,
        actionLabel: isUndo ? undefined : "Undo",
        onAction: isUndo
          ? undefined
          : () => {
              void handleToggleTrash(
                { ...product, trashed_at: optimisticTrashedAt },
                true
              );
            },
      });
    } else {
      showToast({
        tone: "ok",
        title: `Restored ${product.itemNumberFormatted} to Catalog`,
      });
    }

    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trashed: nextTrashed }),
        }
      );
      if (!res.ok) {
        throw new Error("Trash toggle failed");
      }
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Trash toggle failed:", err);
      setProducts((prev) =>
        prev.map((item) =>
          item.id === product.id
            ? { ...item, trashed_at: previousTrashedAt }
            : item
        )
      );
      showToast({
        tone: "error",
        title: `Failed to update ${product.itemNumberFormatted}`,
        detail: "Restored row to its previous state.",
      });
    } finally {
      setPendingTrashIds((prev) => {
        const next = new Set(prev);
        next.delete(product.id);
        return next;
      });
    }
  }

  async function handleToggleListed(product: ProductWithDetails) {
    if (product.trashed_at || pendingListedIds.has(product.id)) return;
    const previousStatus = product.status;
    const nextListed = !isProductListed(product.status);
    const nextStatus = resolveListedToggleStatus({
      nextListed,
      hasApprovedDraft: productHasApprovedDraft(copyStatusMap[product.id]),
    });

    setPendingListedIds((prev) => {
      const next = new Set(prev);
      next.add(product.id);
      return next;
    });
    setProducts((prev) =>
      prev.map((item) =>
        item.id === product.id ? { ...item, status: nextStatus } : item
      )
    );

    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Listed status update failed");
      }
      showToast({
        tone: "ok",
        title: nextListed
          ? `Marked ${product.itemNumberFormatted} as listed`
          : `Unmarked ${product.itemNumberFormatted} as listed`,
      });
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Listed toggle failed:", err);
      setProducts((prev) =>
        prev.map((item) =>
          item.id === product.id ? { ...item, status: previousStatus } : item
        )
      );
      showToast({
        tone: "error",
        title: `Failed to update ${product.itemNumberFormatted}`,
        detail:
          err instanceof Error
            ? err.message
            : "Restored row to its previous state.",
      });
    } finally {
      setPendingListedIds((prev) => {
        const next = new Set(prev);
        next.delete(product.id);
        return next;
      });
    }
  }

  async function handleBulkSetListed(nextListed: boolean) {
    if (isBulkUpdatingListed) return;
    const targets = planBulkListedUpdates(
      products.map((p) => ({
        id: p.id,
        status: p.status,
        trashed_at: p.trashed_at,
        hasApprovedDraft: productHasApprovedDraft(copyStatusMap[p.id]),
      })),
      selectedIds,
      nextListed
    );
    if (targets.length === 0) return;

    const targetMap = new Map(targets.map((t) => [t.id, t]));
    setIsBulkUpdatingListed(true);
    setPendingListedIds((prev) => {
      const next = new Set(prev);
      for (const t of targets) next.add(t.id);
      return next;
    });
    setProducts((prev) =>
      prev.map((item) => {
        const target = targetMap.get(item.id);
        return target ? { ...item, status: target.nextStatus } : item;
      })
    );

    try {
      const results = await runPool(targets, BATCH_CONCURRENCY, (target) =>
        fetch(`/api/workspaces/${workspaceId}/products/${target.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: target.nextStatus }),
        }).then(ensureOk)
      );

      const rollbackById = new Map<string, ProductWithDetails["status"]>();
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          const target = targets[index];
          if (target.previousStatus != null) {
            rollbackById.set(target.id, target.previousStatus);
          }
        }
      });

      if (rollbackById.size > 0) {
        setProducts((prev) =>
          prev.map((item) =>
            rollbackById.has(item.id)
              ? { ...item, status: rollbackById.get(item.id)! }
              : item
          )
        );
      }

      const summary = summarizeBatch(results, {
        ok: (n) =>
          nextListed
            ? `Marked ${n} product(s) as listed`
            : `Marked ${n} product(s) as unlisted`,
        failed: nextListed ? "Mark listed failed" : "Mark unlisted failed",
      });

      showToast({
        tone: summary.tone,
        title: summary.title,
        detail: summary.detail,
      });

      setSelectedIds((prev) => prev.filter((id) => rollbackById.has(id)));
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Bulk listed update failed:", err);
      setProducts((prev) =>
        prev.map((item) => {
          const target = targetMap.get(item.id);
          return target && target.previousStatus != null
            ? { ...item, status: target.previousStatus }
            : item;
        })
      );
      showToast({
        tone: "error",
        title: nextListed ? "Mark listed failed" : "Mark unlisted failed",
        detail: "Restored selected products to their previous state.",
      });
    } finally {
      setIsBulkUpdatingListed(false);
      setPendingListedIds((prev) => {
        const next = new Set(prev);
        for (const t of targets) next.delete(t.id);
        return next;
      });
    }
  }

  async function handleDeleteForever(product: ProductWithDetails) {
    setIsDeletingForever(true);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        showToast({
          tone: "error",
          title: `Failed to delete ${product.itemNumberFormatted}`,
          detail: data.error || "Please try again.",
        });
        return;
      }
      setProducts((prev) => prev.filter((item) => item.id !== product.id));
      setSelectedIds((prev) => prev.filter((id) => id !== product.id));
      showToast({
        tone: "ok",
        title: `Deleted ${product.itemNumberFormatted} forever`,
      });
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Delete forever failed:", err);
      showToast({
        tone: "error",
        title: `Failed to delete ${product.itemNumberFormatted}`,
        detail: "Please try again.",
      });
    } finally {
      setIsDeletingForever(false);
    }
  }

  async function handleBulkSetTrashed(
    targets: ProductWithDetails[],
    nextTrashed: boolean
  ) {
    if (targets.length === 0 || isBulkTrashing) return;
    const prevById = new Map(targets.map((p) => [p.id, p.trashed_at]));
    const nextStamp = nextTrashed ? new Date().toISOString() : null;

    setIsBulkTrashing(true);
    setProducts((prev) =>
      prev.map((item) =>
        prevById.has(item.id) ? { ...item, trashed_at: nextStamp } : item
      )
    );

    try {
      const results = await runPool(targets, BATCH_CONCURRENCY, (p) =>
        fetch(`/api/workspaces/${workspaceId}/products/${p.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trashed: nextTrashed }),
        }).then(ensureOk)
      );

      const failedIds = new Set<string>();
      results.forEach((res, idx) => {
        if (res.status === "rejected") failedIds.add(targets[idx]!.id);
      });

      if (failedIds.size > 0) {
        setProducts((prev) =>
          prev.map((item) =>
            failedIds.has(item.id)
              ? { ...item, trashed_at: prevById.get(item.id) ?? null }
              : item
          )
        );
      }

      const summary = summarizeBatch(results, {
        ok: (n) =>
          nextTrashed
            ? `Moved ${n} product(s) to Trash`
            : `Restored ${n} product(s)`,
        failed: nextTrashed ? "Move to Trash failed" : "Restore failed",
      });
      showToast({
        tone: summary.tone,
        title: summary.title,
        detail: summary.detail,
      });

      setSelectedIds((prev) => prev.filter((id) => failedIds.has(id)));
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Bulk trash update failed:", err);
      setProducts((prev) =>
        prev.map((item) =>
          prevById.has(item.id)
            ? { ...item, trashed_at: prevById.get(item.id) ?? null }
            : item
        )
      );
      showToast({
        tone: "error",
        title: nextTrashed ? "Move to Trash failed" : "Restore failed",
        detail: "Restored selected rows to their previous state.",
      });
    } finally {
      setIsBulkTrashing(false);
    }
  }

  async function handleBulkDeleteForever(targets: ProductWithDetails[]) {
    if (targets.length === 0 || isBulkTrashing) return;
    setIsBulkTrashing(true);

    try {
      const results = await runPool(targets, BATCH_CONCURRENCY, (p) =>
        fetch(`/api/workspaces/${workspaceId}/products/${p.id}`, {
          method: "DELETE",
        }).then(ensureOk)
      );

      const deletedIds = new Set<string>();
      results.forEach((res, idx) => {
        if (res.status === "fulfilled") deletedIds.add(targets[idx]!.id);
      });

      if (deletedIds.size > 0) {
        setProducts((prev) => prev.filter((item) => !deletedIds.has(item.id)));
        setSelectedIds((prev) => prev.filter((id) => !deletedIds.has(id)));
      }

      const summary = summarizeBatch(results, {
        ok: (n) => `Deleted ${n} product(s) forever`,
        failed: "Delete forever failed",
      });
      showToast({
        tone: summary.tone,
        title: summary.title,
        detail: summary.detail,
      });

      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Bulk delete forever failed:", err);
      showToast({
        tone: "error",
        title: "Delete forever failed",
        detail: "Please try again.",
      });
    } finally {
      setIsBulkTrashing(false);
    }
  }

  async function saveProductPriceField(
    productId: string,
    field: "quotation_price" | "custom_listing_price",
    nextValue: string | null
  ) {
    const target = products.find((item) => item.id === productId);
    const previousValue = target?.[field] ?? null;
    const normalizedValue = nextValue?.trim() || null;
    const itemLabel = target?.itemNumberFormatted || "product";
    const isCustom = field === "custom_listing_price";

    if (isCustom) {
      setEditingSellPriceId(null);
    } else {
      setEditingPriceId(null);
    }

    setProducts((prev) =>
      prev.map((item) =>
        item.id === productId ? { ...item, [field]: normalizedValue } : item
      )
    );
    showToast({
      tone: "ok",
      title: isCustom
        ? normalizedValue
          ? `Set custom sell price ${normalizedValue} on ${itemLabel}`
          : `Reset sell price to Auto on ${itemLabel}`
        : normalizedValue
          ? `Saved price ${normalizedValue} on ${itemLabel}`
          : `Cleared price on ${itemLabel}`,
    });

    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${productId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [field]: normalizedValue }),
        }
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(
          errBody?.error ||
            (isCustom ? "Save sell price failed" : "Save price failed")
        );
      }
      const data = await res.json().catch(() => ({}));
      startTransition(() => {
        router.refresh();
      });
      // The listing is already in the sheet: update its row in the background.
      if (data?.sheetResync === true) {
        void resyncSheetRow(workspaceId, productId).then((result) => {
          showToast(sheetResyncToast(result));
          startTransition(() => {
            router.refresh();
          });
        });
      }
    } catch (err) {
      console.error(
        isCustom ? "Save sell price failed:" : "Save price failed:",
        err
      );
      setProducts((prev) =>
        prev.map((item) =>
          item.id === productId ? { ...item, [field]: previousValue } : item
        )
      );
      showToast({
        tone: "error",
        title: isCustom
          ? `Failed to save sell price on ${itemLabel}`
          : `Failed to save price on ${itemLabel}`,
        detail:
          err instanceof Error && err.message
            ? `${err.message} Reverted to previous value.`
            : "Reverted to previous value.",
      });
    }
  }

  const [isBatchGenerating, setIsBatchGenerating] = useState(false);
  const [isBatchQueueingI2I, setIsBatchQueueingI2I] = useState(false);
  const [isCloudAutoBuilding, setIsCloudAutoBuilding] = useState(false);
  useLeaveWarning(isCloudAutoBuilding);
  const [isDownloadingBatchZip, setIsDownloadingBatchZip] = useState(false);
  /** Listing Export progress text; non-null while an export runs. */
  const [listingExportProgress, setListingExportProgress] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const {
    toast: activityToast,
    showToast,
    dismissToast: dismissActivityToast,
  } = useActivityToast();

  const hasBuiltRecords =
    jobs.length > 0 ||
    Object.values(copyStatusMap).some(
      (s) => Boolean(s.latestDraft) || Boolean(s.latestJob)
    ) ||
    Object.values(sceneStatusMap).some(
      (s) => s.hasPromptPack || s.sceneCount > 0
    );

  function requestResetBuilt() {
    const scopeLabel =
      selectedIds.length > 0
        ? `${selectedIds.length} selected product(s)`
        : "all products in the active shop";
    setConfirmState({ kind: "reset", scopeLabel });
  }

  async function executeResetBuilt() {
    setIsResetting(true);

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
        showToast({
          tone: "error",
          title: "Reset failed",
          detail: data.error || "Failed to reset built records.",
        });
        return;
      }

      if (targetIds && targetIds.length > 0) {
        const targetSet = new Set(targetIds);
        setJobs((prev) => prev.filter((j) => !targetSet.has(j.product_id)));
        setCloudAutoBuildMap((prev) => {
          const next = { ...prev };
          for (const id of targetIds) {
            delete next[id];
          }
          return next;
        });
        setCopyStatusMap((prev) => {
          const next = { ...prev };
          for (const id of targetIds) {
            delete next[id];
          }
          return next;
        });
        setSceneStatusMap((prev) => {
          const next = { ...prev };
          for (const id of targetIds) {
            delete next[id];
          }
          return next;
        });
      } else {
        setJobs([]);
        setCloudAutoBuildMap({});
        setCopyStatusMap({});
        setSceneStatusMap({});
      }

      setSelectedIds([]);
      showToast({
        tone: "ok",
        title: `Reset ${data.resetProductCount ?? 0} product(s)`,
        detail: `Removed ${data.deletedDrafts ?? 0} draft(s), ${data.deletedJobs ?? 0} job(s), ${data.deletedScenes ?? 0} scene(s), ${data.deletedPromptPacks ?? 0} prompt pack(s).`,
      });
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Reset built failed:", err);
      showToast({
        tone: "error",
        title: "Reset failed",
        detail: "Failed to reset built records.",
      });
    } finally {
      setIsResetting(false);
    }
  }

  async function handleClearQueueHistory() {
    if (isClearingHistory) return;
    setIsClearingHistory(true);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/jobs`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast({
          tone: "error",
          title: "Clear history failed",
          detail: data.error || "Failed to clear queue history.",
        });
        return;
      }

      const isActiveStatus = (status: string) =>
        status === "queued" || status === "processing";

      setJobs((prev) => prev.filter((j) => isActiveStatus(j.status)));
      setCloudAutoBuildMap((prev) => {
        const next: Record<string, CloudAutoBuildItemState> = {};
        for (const [id, item] of Object.entries(prev)) {
          if (isActiveStatus(item.status)) {
            next[id] = item;
          }
        }
        return next;
      });
      setCopyStatusMap((prev) => {
        const next: Record<string, ProductCopyStatus> = {};
        for (const [id, entry] of Object.entries(prev)) {
          next[id] = {
            ...entry,
            latestJob:
              entry.latestJob && isActiveStatus(entry.latestJob.status)
                ? entry.latestJob
                : null,
          };
        }
        return next;
      });

      const deletedCount = Number(data.deletedCount ?? 0);
      showToast({
        tone: "ok",
        title: "Cleared queue history",
        detail:
          deletedCount > 0
            ? `Removed ${deletedCount} finished job(s) from queue history.`
            : "Cleared finished items from queue view.",
      });
    } catch (err) {
      console.error("Clear queue history failed:", err);
      showToast({
        tone: "error",
        title: "Clear history failed",
        detail: "Failed to clear queue history.",
      });
    } finally {
      setIsClearingHistory(false);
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

    try {
      const results = await runPool(targetProductIds, BATCH_CONCURRENCY, (productId) =>
        fetch(`/api/workspaces/${workspaceId}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId,
            kind: "copywriting.create",
          }),
        }).then(ensureOk)
      );

      const summary = summarizeBatch(results, {
        ok: (n) => `Queued copywriting for ${n} product(s)`,
        failed: "Batch copywriting failed",
      });

      showToast({
        tone: summary.tone,
        title: summary.title,
        detail: summary.detail,
        actionLabel: "View Queue",
        onAction: () => setBatchModalOpen(true),
      });
      setSelectedIds([]);
      await pollJobs();
      if (summary.succeeded > 0) {
        setBatchModalOpen(true);
      }
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Batch generate failed:", err);
      showToast({
        tone: "error",
        title: "Batch copywriting failed",
        detail: "Failed to enqueue batch jobs.",
      });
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

    try {
      const requests = targetProductIds.flatMap((productId) => [
        () =>
          fetch(`/api/workspaces/${workspaceId}/jobs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              productId,
              kind: "copywriting.create",
            }),
          }),
        () =>
          fetch(
            `/api/workspaces/${workspaceId}/products/${productId}/scene-prompts`,
            { method: "POST" }
          ),
      ]);
      const results = await runPool(requests, BATCH_CONCURRENCY, (send) =>
        send().then(ensureOk)
      );

      const summary = summarizeBatch(results, {
        ok: (n) => `Queued ${n} Copy + I2I ($0) job(s)`,
        failed: "Copy + I2I queue failed",
      });

      showToast({
        tone: summary.tone,
        title: summary.title,
        detail: summary.detail ?? `Across ${targetProductIds.length} product(s).`,
        actionLabel: "View Queue",
        onAction: () => setBatchModalOpen(true),
      });
      setSelectedIds([]);
      await pollJobs();
      if (summary.succeeded > 0) {
        setBatchModalOpen(true);
      }
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Batch Copy + I2I failed:", err);
      showToast({
        tone: "error",
        title: "Copy + I2I queue failed",
        detail: "Failed to enqueue Copy + I2I jobs.",
      });
    } finally {
      setIsBatchQueueingI2I(false);
    }
  }

  async function handleBatchDownloadFlowZip(overrideIds?: string[]) {
    const targetIds = Array.isArray(overrideIds) ? overrideIds : selectedIds;
    if (targetIds.length === 0) return;
    setIsDownloadingBatchZip(true);
    showToast({
      tone: "info",
      title: "Preparing Flow ZIP...",
      detail: `Packaging ${targetIds.length} product(s).`,
    });

    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/scene-prompts/batch-download`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: targetIds }),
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
      showToast({
        tone: "ok",
        title: `Downloaded ${downloadName}`,
        detail: `Packaged ${targetIds.length} item(s).`,
      });
    } catch (err) {
      showToast({
        tone: "error",
        title: "Flow ZIP download failed",
        detail:
          err instanceof Error ? err.message : "Failed to download Flow ZIP.",
      });
    } finally {
      setIsDownloadingBatchZip(false);
    }
  }

  /** Listing Export of the selected rows, built in the browser. The selection stays. */
  async function handleExportListings() {
    const targetIds = [...selectedIds];
    if (targetIds.length === 0 || targetIds.length > LISTING_EXPORT_MAX_ROWS || listingExportProgress !== null) return;
    setListingExportProgress("Preparing export...");
    showToast({ tone: "progress", title: "Exporting listings...", detail: `Preparing ${targetIds.length} listing(s).` });
    try {
      const { runListingExport } = await import("@/lib/export/listing-export-client");
      const result = await runListingExport({
        workspaceId,
        productIds: targetIds,
        mode: "batch",
        onProgress: ({ done, total }) => {
          const label = total > 0 ? `Adding photo ${Math.min(done + 1, total)} of ${total}` : "Writing listing.xlsx...";
          setListingExportProgress(label);
          showToast({
            tone: "progress",
            title: "Exporting listings...",
            detail: label,
            progressPercent: total > 0 ? Math.round((done / total) * 100) : 100,
          });
        },
      });
      showToast(listingExportToast(result, "batch"));
    } catch (err) {
      showToast({
        tone: "error",
        title: "Listing export failed",
        detail: err instanceof Error ? err.message : "Failed to export listings.",
      });
    } finally {
      setListingExportProgress(null);
    }
  }

  function progressFromAutoBuild(
    p: CloudAutoBuildProgress,
    skipImages = false
  ): number {
    if (skipImages) {
      if (p.step === "copy") return 35;
      if (p.step === "prompts") return 75;
      return 100;
    }
    if (p.step === "copy") return 15;
    if (p.step === "prompts") return 35;
    if (p.step === "images") {
      const total = Math.max(1, p.totalImages ?? 4);
      const done = Math.max(0, p.completedImages ?? 0);
      return Math.min(99, 35 + Math.round((done / total) * 65));
    }
    return 100;
  }

  async function handleBatchCloudAutoBuild(options?: { skipImages?: boolean }) {
    const targetProductIds =
      selectedIds.length > 0
        ? selectedIds
        : ungeneratedProducts.map((p) => p.id);

    if (targetProductIds.length === 0) return;

    const skipImages = Boolean(options?.skipImages);
    const runLabel = skipImages ? "Cloud Copy + Prompts" : "Cloud One-Shot";
    const trackLabel = skipImages ? "FLOW PACK" : "SCENES";

    setIsCloudAutoBuilding(true);
    showToast({
      tone: "progress",
      title: `Starting ${runLabel} (0/${targetProductIds.length})`,
      detail: `Preparing ${targetProductIds.length} product(s)...`,
      progressPercent: 5,
      actionLabel: "View Queue",
      onAction: () => setBatchModalOpen(true),
    });

    const now = Date.now();
    setCloudAutoBuildMap((prev) => {
      const next = { ...prev };
      for (const id of targetProductIds) {
        next[id] = {
          productId: id,
          status: "queued",
          step: "queued",
          trackLabel,
          message: `Queued in ${runLabel} batch`,
          progressPercent: 0,
          error: null,
          updatedAt: now,
        };
      }
      return next;
    });

    let builtCount = 0;
    let failedProductCount = 0;
    let firstProductError: string | null = null;
    let totalVariants = 0;
    let totalFailedImages = 0;
    let firstSceneError: string | null = null;
    let currentProductId: string | null = null;
    const builtProductIds: string[] = [];

    try {
      for (let i = 0; i < targetProductIds.length; i += 1) {
        const productId = targetProductIds[i];
        currentProductId = productId;
        const prod = products.find((p) => p.id === productId);
        const label = prod?.itemNumberFormatted || `#${i + 1}`;
        let lastSyncedStep: string | null = null;

        setCloudAutoBuildMap((prev) => ({
          ...prev,
          [productId]: {
            productId,
            status: "processing",
            step: "copy",
            trackLabel,
            message: `Starting ${runLabel}...`,
            progressPercent: 10,
            error: null,
            updatedAt: Date.now(),
          },
        }));

        try {
          const res = await runCloudAutoBuildForProduct({
            workspaceId,
            productId,
            skipImages,
            onProgress: (p) => {
              const itemPct = progressFromAutoBuild(p, skipImages);
              const overallPct = Math.round(
                ((i + itemPct / 100) / targetProductIds.length) * 100
              );
              showToast({
                tone: "progress",
                title: `${skipImages ? "Planning" : "Auto-building"} ${label} (${i + 1}/${targetProductIds.length})`,
                detail: p.message,
                progressPercent: overallPct,
                actionLabel: "View Queue",
                onAction: () => setBatchModalOpen(true),
              });
              setCloudAutoBuildMap((prev) => ({
                ...prev,
                [productId]: {
                  productId,
                  status: "processing",
                  step: p.step,
                  trackLabel,
                  message: p.message,
                  completedImages: p.completedImages,
                  totalImages: p.totalImages,
                  progressPercent: itemPct,
                  error: null,
                  updatedAt: Date.now(),
                },
              }));
              if (
                (p.step === "prompts" || p.step === "images") &&
                lastSyncedStep !== p.step
              ) {
                lastSyncedStep = p.step;
                void pollJobs();
              }
            },
          });

          builtCount += 1;
          builtProductIds.push(productId);
          totalVariants += res.variants.length;
          totalFailedImages += res.failedCount;
          if (!firstSceneError && res.errors[0]) {
            firstSceneError = res.errors[0];
          }

          const totalPlanned = res.pack.prompts.length;
          setCloudAutoBuildMap((prev) => ({
            ...prev,
            [productId]: skipImages
              ? {
                  productId,
                  status: "completed",
                  step: "done",
                  trackLabel: "FLOW PACK",
                  completedImages: 0,
                  totalImages: totalPlanned,
                  progressPercent: 100,
                  message: `Copy + ${totalPlanned} Flow prompt(s) ready`,
                  error: null,
                  updatedAt: Date.now(),
                }
              : {
                  productId,
                  status: res.failedCount > 0 ? "failed" : "completed",
                  step: res.failedCount > 0 ? "error" : "done",
                  trackLabel: "SCENES",
                  completedImages: res.variants.length,
                  totalImages: totalPlanned,
                  progressPercent: 100,
                  message:
                    res.failedCount > 0
                      ? `Saved ${res.variants.length}/${totalPlanned} clean scene(s)`
                      : `Saved ${res.variants.length} clean scene(s)`,
                  error:
                    res.failedCount > 0
                      ? res.errors[0]
                        ? `Saved ${res.variants.length}/${totalPlanned} scenes — ${res.errors[0]}`
                        : `${res.failedCount} scene render(s) failed`
                      : null,
                  updatedAt: Date.now(),
                },
          }));

          await pollJobs();
          startTransition(() => {
            router.refresh();
          });
        } catch (itemErr) {
          const itemMsg =
            itemErr instanceof Error ? itemErr.message : `${runLabel} failed.`;
          if (/insufficient credits|quota|unauthorized|forbidden/i.test(itemMsg)) {
            throw itemErr;
          }
          failedProductCount += 1;
          if (!firstProductError) {
            firstProductError = itemMsg;
          }
          setCloudAutoBuildMap((prev) => ({
            ...prev,
            [productId]: {
              productId,
              status: "failed",
              step: "error",
              trackLabel,
              progressPercent: 100,
              message: `${runLabel} failed`,
              error: itemMsg,
              updatedAt: Date.now(),
            },
          }));
          await pollJobs();
        }
      }

      if (skipImages) {
        setSelectedIds(builtProductIds);
        showToast({
          tone: failedProductCount > 0 ? (builtCount > 0 ? "info" : "error") : "ok",
          title:
            failedProductCount > 0
              ? `${runLabel}: ${builtCount} built, ${failedProductCount} failed`
              : `Cloud Copy + Prompts finished (${builtCount} listing${builtCount === 1 ? "" : "s"})`,
          detail:
            failedProductCount > 0
              ? firstProductError ?? "Check Queue for details."
              : "Rows selected — click Flow ZIP to render scenes free in Google Flow.",
          actionLabel:
            builtProductIds.length > 0
              ? `Flow ZIP (${builtProductIds.length})`
              : "View Queue",
          onAction:
            builtProductIds.length > 0
              ? () => void handleBatchDownloadFlowZip(builtProductIds)
              : () => setBatchModalOpen(true),
          autoDismissMs: 9000,
        });
      } else {
        setSelectedIds([]);
        showToast({
          tone: totalFailedImages > 0 || failedProductCount > 0 ? "error" : "ok",
          title:
            failedProductCount > 0
              ? `Cloud One-Shot: ${builtCount} built, ${failedProductCount} failed`
              : `Cloud One-Shot finished (${builtCount} listing${builtCount === 1 ? "" : "s"})`,
          detail: `${totalVariants} clean image(s) saved${
            totalFailedImages > 0
              ? ` · ${totalFailedImages} failed${firstSceneError ? `: ${firstSceneError}` : ""}`
              : failedProductCount > 0 && firstProductError
                ? ` · ${firstProductError}`
                : "."
          }`,
          actionLabel: "View Queue",
          onAction: () => setBatchModalOpen(true),
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : `${runLabel} failed.`;
      setCloudAutoBuildMap((prev) => {
        const next = { ...prev };
        if (currentProductId) {
          next[currentProductId] = {
            productId: currentProductId,
            status: "failed",
            step: "error",
            trackLabel,
            progressPercent: 100,
            message: `${runLabel} failed`,
            error: msg,
            updatedAt: Date.now(),
          };
        }
        for (const id of targetProductIds) {
          if (next[id]?.status === "queued") {
            next[id] = {
              ...next[id],
              status: "failed",
              step: "error",
              trackLabel,
              progressPercent: 0,
              message: "Stopped before start",
              error: msg,
              updatedAt: Date.now(),
            };
          }
        }
        return next;
      });
      await pollJobs();
      showToast({
        tone: "error",
        title: `${runLabel} stopped after ${builtCount} listing(s)`,
        detail: msg,
        actionLabel: "View Queue",
        onAction: () => setBatchModalOpen(true),
      });
    } finally {
      setIsCloudAutoBuilding(false);
    }
  }

  function renderAlsoInBadge(productId: string) {
    const badge = formatAlsoInBadge(siblingShopsByProduct[productId] ?? []);
    if (!badge) return null;
    return (
      <span
        title={badge.title}
        className="chip self-start max-w-[220px] 2xl:max-w-[360px] border border-line bg-info-bg text-info-fg"
      >
        <span className="truncate">{badge.label}</span>
      </span>
    );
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

  const copyTargetProducts = useMemo(() => {
    if (activeStatus === "trashed") return [];
    if (selectedIds.length > 0) {
      const selectedSet = new Set(selectedIds);
      return products.filter((p) => !p.trashed_at && selectedSet.has(p.id));
    }
    return filteredProducts.filter((p) => !p.trashed_at);
  }, [activeStatus, selectedIds, products, filteredProducts]);

  const trackedJobsByKey = new Map<string, JobRecord>();
  for (const job of jobs) {
    if (
      job.kind !== "copywriting.create" &&
      job.kind !== "copywriting.tweak" &&
      job.kind !== "scene.prompts"
    ) {
      continue;
    }
    const trackKey = `${job.product_id}:${job.kind === "scene.prompts" ? "i2i" : "copy"}`;
    const existing = trackedJobsByKey.get(trackKey);
    if (
      !existing ||
      new Date(job.created_at).getTime() >
        new Date(existing.created_at).getTime()
    ) {
      trackedJobsByKey.set(trackKey, job);
    }
  }
  const cloudBuildEntries = Object.values(cloudAutoBuildMap);
  const batchTotalCount = trackedJobsByKey.size + cloudBuildEntries.length;
  const batchActiveCount =
    Array.from(trackedJobsByKey.values()).filter(
      (j) => j.status === "queued" || j.status === "processing"
    ).length +
    cloudBuildEntries.filter(
      (b) => b.status === "queued" || b.status === "processing"
    ).length;

  // Retry a failed job from the batch queue by enqueueing a fresh copy of it.
  async function handleRetryJob(job: JobRecord) {
    const retry = buildRetryRequest(workspaceId, job);
    const res = await fetch(retry.url, retry.init);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      showToast({
        tone: "error",
        title: "Retry failed",
        detail: data.error || res.statusText,
      });
      return;
    }
    showToast({
      tone: "ok",
      title: "Re-queued job",
    });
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
        showToast({
          tone: "info",
          title: "Cancelled job",
        });
      }
    } catch (err) {
      console.error("Failed to cancel job:", err);
    }
  }

  async function handleCancelAllQueued() {
    if (isCancellingAllQueued) return;
    setIsCancellingAllQueued(true);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/jobs/cancel-all`,
        { method: "POST" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast({
          tone: "error",
          title: "Cancel queued failed",
          detail: data.error || "Failed to cancel queued jobs.",
        });
        return;
      }

      const cancelledJobs: JobRecord[] = Array.isArray(data.jobs) ? data.jobs : [];
      const cancelledById = new Map<string, JobRecord>(
        cancelledJobs.map((j) => [j.id, j])
      );

      setJobs((prev) => prev.map((j) => cancelledById.get(j.id) ?? j));
      setCopyStatusMap((prev) => {
        let changed = false;
        const next: Record<string, ProductCopyStatus> = { ...prev };
        for (const [id, entry] of Object.entries(prev)) {
          if (entry.latestJob && cancelledById.has(entry.latestJob.id)) {
            next[id] = {
              ...entry,
              latestJob: cancelledById.get(entry.latestJob.id)!,
            };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      startTransition(() => {
        router.refresh();
      });
      const n = Number(data.cancelledCount ?? cancelledById.size);
      showToast({
        tone: "info",
        title:
          n > 0
            ? `Cancelled ${n} queued ${n === 1 ? "job" : "jobs"}`
            : "No queued jobs to cancel",
      });
    } catch (err) {
      console.error("Failed to cancel queued jobs:", err);
      showToast({
        tone: "error",
        title: "Cancel queued failed",
        detail: "Failed to cancel queued jobs.",
      });
    } finally {
      setIsCancellingAllQueued(false);
    }
  }

  return (
    <div className={`flex flex-col gap-4 ${selectedCount > 0 ? "pb-28 lg:pb-24" : ""}`}>
      {/* Editorial Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-3xl font-bold tracking-tight">
            My Products
          </h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted">
            <span>
              {totalProducts} in shop · next{" "}
              <span className="font-mono font-semibold text-ink">
                #{String(nextItemNumber).padStart(3, "0")}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <Link
              href="/shop-profiles"
              data-testid="catalog-pricing-pill"
              className="font-semibold text-muted underline decoration-hair underline-offset-4 transition hover:text-ink hover:decoration-line whitespace-nowrap"
              title="Configure shop markup pricing rule"
            >
              {(() => {
                const summary = formatPricingRuleSummary(
                  activeShopPricing.markupMultiplier,
                  activeShopPricing.rounding
                );
                return summary ? `Pricing: ${summary}` : "Set markup pricing";
              })()}
            </Link>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              data-testid="catalog-oneshot-guide-toggle"
              aria-expanded={guideOpen}
              onClick={() => setGuideVisibility(!guideOpen)}
              className={`inline-flex items-center gap-1 font-semibold underline decoration-hair underline-offset-4 transition hover:text-ink hover:decoration-line whitespace-nowrap cursor-pointer ${
                guideOpen ? "text-ink decoration-accent" : "text-muted"
              }`}
              title="Show or hide the 4-step One-Shot workflow guide"
            >
              <BookOpen size={13} aria-hidden="true" />
              <span>{guideOpen ? "Hide Guide" : "How to One-Shot"}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setBatchModalOpen(true)}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-control border border-hair bg-card px-3 text-xs font-semibold text-ink transition hover:border-line hover:bg-bg-2 whitespace-nowrap"
            title={
              workerPresence?.state === "online"
                ? "Local worker connected · Inspect batch queue"
                : "No local worker seen · Inspect batch queue"
            }
          >
            <span
              className={`h-2 w-2 rounded-full ${
                workerPresence?.state === "online"
                  ? "bg-live-dot"
                  : "bg-warn-fg"
              }`}
              aria-hidden="true"
            />
            <Layers size={14} aria-hidden="true" />
            <span>Queue</span>
            {batchTotalCount > 0 && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold whitespace-nowrap ${
                  batchActiveCount > 0
                    ? "bg-accent text-accent-on"
                    : "bg-bg-2 text-ink"
                }`}
              >
                {batchActiveCount}/{batchTotalCount}
              </span>
            )}
          </button>

          {/* Style 1: Split Button + Popover Menu */}
          {filteredProducts.length > 0 && (() => {
            const targetCount =
              selectedCount > 0 ? selectedCount : ungeneratedProducts.length;
            return (
              <div className="relative inline-flex" ref={generateMenuRef}>
                {batchMode === "cloud" && scenesEnabled ? (
                  <button
                    type="button"
                    onClick={() => void handleBatchCloudAutoBuild({ skipImages: false })}
                    disabled={isCloudAutoBuilding || targetCount === 0}
                    className="btn-secondary min-h-[40px] rounded-r-none border-r-0 px-3.5 text-xs whitespace-nowrap"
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
                          : "All Built"}
                    </span>
                  </button>
                ) : batchMode === "cloud-prompts" && cloudCopyEnabled ? (
                  <button
                    type="button"
                    onClick={() => void handleBatchCloudAutoBuild({ skipImages: true })}
                    disabled={isCloudAutoBuilding || targetCount === 0}
                    className="btn-secondary min-h-[40px] rounded-r-none border-r-0 px-3.5 text-xs whitespace-nowrap"
                  >
                    {isCloudAutoBuilding ? (
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Wand2 size={14} aria-hidden="true" />
                    )}
                    <span>
                      {selectedCount > 0
                        ? "Copy + I2I (Cloud)"
                        : ungeneratedProducts.length > 0
                          ? `One-Shot ${ungeneratedProducts.length} Unbuilt (Cloud Prompts)`
                          : "All Built"}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleBatchGenerateCopyAndPrompts}
                    disabled={isBatchQueueingI2I || targetCount === 0}
                    className="btn-secondary min-h-[40px] rounded-r-none border-r-0 px-3.5 text-xs whitespace-nowrap"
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
                          : "All Built"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="catalog-generate-mode-trigger"
                  aria-haspopup="menu"
                  aria-expanded={generateMenuOpen}
                  aria-label="Choose generate mode"
                  onClick={() => setGenerateMenuOpen((prev) => !prev)}
                  className="btn-secondary min-h-[40px] rounded-l-none px-2.5 text-xs"
                >
                  <ChevronDown
                    size={15}
                    className={`transition-transform duration-150 ${generateMenuOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>

                {generateMenuOpen && (
                  <div
                    role="menu"
                    data-testid="catalog-generate-mode-menu"
                    className="absolute right-0 top-full z-40 mt-2 w-[min(340px,calc(100vw-2rem))] rounded-card border-2 border-line bg-card p-2.5 text-ink shadow-hard-lg flex flex-col gap-2"
                  >
                    <div className="mono-head px-1">Choose Generate Mode</div>
                    <div
                      role="tablist"
                      aria-label="Batch workflow mode"
                      onKeyDown={handleBatchModeKeyDown}
                      className="flex flex-col gap-1.5"
                    >
                      {scenesEnabled && (
                        <button
                          ref={cloudModeTabRef}
                          type="button"
                          role="tab"
                          aria-selected={batchMode === "cloud"}
                          onClick={() => {
                            setBatchMode("cloud");
                            setGenerateMenuOpen(false);
                          }}
                          className={`flex flex-col gap-0.5 rounded-control border-2 px-3 py-2 text-left transition cursor-pointer ${
                            batchMode === "cloud"
                              ? "border-line bg-accent-soft shadow-hard-xs"
                              : "border-hair bg-bg hover:border-line"
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold text-ink">
                            <Zap size={13} aria-hidden="true" />
                            Auto Words + Photos (Cloud)
                          </span>
                          <span className="text-[11px] text-muted">
                            Writes Etsy copy &amp; renders clean scene photos automatically.
                          </span>
                        </button>
                      )}
                      {cloudCopyEnabled && (
                        <button
                          ref={cloudPromptsModeTabRef}
                          type="button"
                          role="tab"
                          aria-selected={batchMode === "cloud-prompts"}
                          onClick={() => {
                            setBatchMode("cloud-prompts");
                            setGenerateMenuOpen(false);
                          }}
                          className={`flex flex-col gap-0.5 rounded-control border-2 px-3 py-2 text-left transition cursor-pointer ${
                            batchMode === "cloud-prompts"
                              ? "border-line bg-accent-soft shadow-hard-xs"
                              : "border-hair bg-bg hover:border-line"
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold text-ink">
                            <Wand2 size={13} aria-hidden="true" />
                            Cloud Prompts
                          </span>
                          <span className="text-[11px] text-muted">
                            Writes copy &amp; prompts in Cloud; download Flow ZIP for free photos.
                          </span>
                        </button>
                      )}
                      <button
                        ref={flowModeTabRef}
                        type="button"
                        role="tab"
                        aria-selected={batchMode === "flow"}
                        onClick={() => {
                          setBatchMode("flow");
                          setGenerateMenuOpen(false);
                        }}
                        className={`flex flex-col gap-0.5 rounded-control border-2 px-3 py-2 text-left transition cursor-pointer ${
                          batchMode === "flow"
                            ? "border-line bg-accent-soft shadow-hard-xs"
                            : "border-hair bg-bg hover:border-line"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold text-ink">
                          <Sparkles size={13} aria-hidden="true" />
                          $0 Free Helper
                        </span>
                        <span className="text-[11px] text-muted">
                          Uses your local helper at $0 API cost + Flow ZIP photos.
                        </span>
                      </button>
                    </div>

                    {(batchMode === "flow" ||
                      (batchMode === "cloud-prompts" && cloudCopyEnabled)) && (
                      <div className="border-t border-hair pt-2 flex flex-col gap-1.5">
                        <div className="mono-head px-1">Photo Pack Tools</div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setGenerateMenuOpen(false);
                              void handleBatchDownloadFlowZip();
                            }}
                            disabled={isDownloadingBatchZip || selectedCount === 0}
                            className="btn-secondary min-h-[36px] flex-1 px-2.5 text-xs"
                          >
                            {isDownloadingBatchZip ? (
                              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <Download size={13} aria-hidden="true" />
                            )}
                            <span>
                              {selectedCount > 0
                                ? `Flow ZIP (${selectedCount})`
                                : "Flow ZIP (Select rows)"}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGenerateMenuOpen(false);
                              setBatchUploadModalOpen(true);
                            }}
                            disabled={selectedCount === 0 && needsImagesProducts.length === 0}
                            className="btn-secondary min-h-[36px] flex-1 px-2.5 text-xs"
                          >
                            <Upload size={13} aria-hidden="true" />
                            <span>Upload Scenes</span>
                          </button>
                        </div>
                        {needsImagesProducts.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const batch = needsImagesProducts.slice(0, 30);
                              setSelectedIds(batch.map((p) => p.id));
                              setGenerateMenuOpen(false);
                              if (needsImagesProducts.length > 30) {
                                showToast({
                                  tone: "info",
                                  title: "Selected first 30 listings",
                                  detail: `Batch Flow ZIP supports up to 30 listings per download (${needsImagesProducts.length} total need images).`,
                                });
                              }
                            }}
                            className="btn-secondary min-h-[36px] w-full px-2.5 text-xs"
                          >
                            <CheckSquare size={13} aria-hidden="true" />
                            <span>
                              Select Needs Images ({Math.min(needsImagesProducts.length, 30)})
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          <Link
            href="/harvest"
            className="btn-primary min-h-[40px] flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus size={16} />
            <span>Add Products</span>
          </Link>
        </div>
      </div>

      {showWorkerNudge && <WorkerNudge />}

      {guideOpen && (
        <OneShotGuide
          surface="catalog"
          defaultMode={batchMode}
          scenesEnabled={scenesEnabled}
          cloudCopyEnabled={cloudCopyEnabled}
          onModeChange={(nextMode) => {
            if (nextMode === "cloud" && !scenesEnabled) return;
            if (nextMode === "cloud-prompts" && !cloudCopyEnabled) return;
            setBatchMode(nextMode);
          }}
          onDismiss={() => setGuideVisibility(false)}
        />
      )}

      {/* Editorial Underline Status Tabs */}
      <div
        className="flex items-center gap-1 overflow-x-auto border-b border-hair"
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
              className={`-mb-px inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition ${
                isActive
                  ? "border-accent font-bold text-ink"
                  : `border-transparent font-semibold text-muted hover:text-ink ${
                      stage.count === 0 ? "opacity-60" : ""
                    }`
              }`}
            >
              <span>{stage.label}</span>
              <span
                className={`font-mono text-xs ${
                  isActive ? "text-accent-text" : "text-muted"
                }`}
              >
                ({stage.count})
              </span>
            </button>
          );
        })}
      </div>

      {/* Single Inline Search & Quiet Tools Strip */}
      <div
        data-testid="catalog-oneshot-toolbar"
        className="flex flex-wrap items-center justify-between gap-2.5"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <form
            onSubmit={handleSearchSubmit}
            className="relative min-w-[200px] flex-1 sm:max-w-xs"
          >
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              type="text"
              aria-label="Search products"
              value={search}
              onChange={(e) => {
                const next = e.target.value;
                setSearch(next);
                syncSearchUrl(next);
              }}
              placeholder="Search #item, title, supplier..."
              className="h-[38px] w-full rounded-control border border-hair bg-card pl-9 pr-3 text-sm text-ink transition focus:border-line focus-visible:outline-2 focus-visible:outline-accent"
            />
          </form>

          {filteredProducts.length > 0 && (() => {
            const targetCount =
              selectedCount > 0 ? selectedCount : ungeneratedProducts.length;
            const activeCreditsPerProduct =
              batchMode === "cloud" && scenesEnabled
                ? cloudCreditsPerProduct
                : batchMode === "cloud-prompts" && cloudCopyEnabled
                ? cloudPromptsCreditsPerProduct
                : 0;
            const activeSelectedCredits = selectedCount * activeCreditsPerProduct;
            const activeOneShotCredits = targetCount * activeCreditsPerProduct;
            const activeModeLabel =
              batchMode === "cloud" && scenesEnabled
                ? "Auto Words + Photos (Cloud)"
                : batchMode === "cloud-prompts" && cloudCopyEnabled
                  ? "Cloud Prompts"
                  : "$0 Free Helper";
            return (
              <div className="hidden lg:flex items-center gap-2 text-xs text-muted">
                <span className="font-mono font-semibold text-ink">
                  {selectedCount > 0
                    ? `${selectedCount} selected${billingEnabled && activeCreditsPerProduct > 0 ? ` · ~${activeSelectedCredits} cr` : ""}`
                    : ungeneratedProducts.length > 0
                      ? `${ungeneratedProducts.length} ready to one-shot${billingEnabled && activeCreditsPerProduct > 0 ? ` · ~${activeOneShotCredits} cr` : ""}`
                      : `All ${filteredProducts.length} built`}
                </span>
                <span aria-hidden="true">·</span>
                <span>{activeModeLabel}</span>
                {selectedCount === 0 && ungeneratedProducts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(ungeneratedProducts.map((p) => p.id))}
                    className="font-semibold text-accent-text underline hover:opacity-80 cursor-pointer"
                  >
                    Select {ungeneratedProducts.length} unbuilt
                  </button>
                )}
              </div>
            );
          })()}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filteredProducts.length > 0 && (
            <button
              type="button"
              data-testid="catalog-select-all-btn"
              onClick={toggleSelectAll}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-control border border-hair bg-card px-3 text-xs font-semibold text-ink transition hover:border-line hover:bg-bg-2 whitespace-nowrap"
            >
              {allSelected === true ? (
                <CheckSquare size={14} aria-hidden="true" />
              ) : (
                <Square size={14} aria-hidden="true" />
              )}
              <span>
                {allSelected === true
                  ? `Deselect all (${selectedCount})`
                  : `Select all (${filteredProducts.length})`}
              </span>
            </button>
          )}

          {selectedCount === 0 && activeStatus !== "trashed" && (
            <button
              type="button"
              onClick={() => setCopyModalOpen(true)}
              disabled={copyTargetProducts.length === 0}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-control border border-hair bg-card px-3 text-xs font-semibold text-ink transition hover:border-line hover:bg-bg-2 disabled:opacity-50 whitespace-nowrap"
            >
              <Copy size={13} aria-hidden="true" />
              <span>Copy to Shop...</span>
            </button>
          )}

          {(batchMode === "flow" ||
            (batchMode === "cloud-prompts" && cloudCopyEnabled)) && (
            <button
              type="button"
              onClick={() => void handleBatchDownloadFlowZip()}
              disabled={isDownloadingBatchZip || selectedCount === 0}
              title="Select rows with generated I2I prompts to download Flow ZIP"
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-control border border-hair bg-card px-3 text-xs font-semibold text-ink transition hover:border-line hover:bg-bg-2 disabled:opacity-50 whitespace-nowrap"
            >
              {isDownloadingBatchZip ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <Download size={13} aria-hidden="true" />
              )}
              <span>
                {selectedCount > 0
                  ? `Flow ZIP (${selectedCount})`
                  : "Flow ZIP (Select rows)"}
              </span>
            </button>
          )}

          <div
            role="group"
            aria-label="Product list view"
            className="inline-flex rounded-control border border-hair bg-bg-2 p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              aria-pressed={viewMode === "cards"}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-semibold transition cursor-pointer ${
                viewMode === "cards"
                  ? "bg-card text-ink shadow-hard-xs"
                  : "text-muted hover:text-ink"
              }`}
            >
              <LayoutGrid size={13} aria-hidden="true" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              aria-pressed={viewMode === "table"}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-semibold transition cursor-pointer ${
                viewMode === "table"
                  ? "bg-card text-ink shadow-hard-xs"
                  : "text-muted hover:text-ink"
              }`}
            >
              <List size={13} aria-hidden="true" />
              <span>Table</span>
            </button>
          </div>
        </div>
      </div>

      {/* Responsive Floating Bottom Bulk Bar (only shown when items are selected) */}
      {selectedCount > 0 && (
        <div
          data-testid="catalog-floating-bulk-bar"
          className="fixed inset-x-3 bottom-20 lg:bottom-5 z-30 mx-auto max-w-5xl rounded-card border-2 border-line bg-ink px-3.5 py-2.5 text-bg shadow-hard-lg flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-xs font-bold">
              {selectedCount} selected
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedIds([]);
                setMoreMenuOpen(false);
              }}
              className="inline-flex items-center gap-1 rounded-control border border-bg/30 px-2 py-1 text-xs font-semibold text-bg/90 hover:bg-bg/10 cursor-pointer"
            >
              <X size={13} aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeStatus !== "trashed" && (
              <button
                type="button"
                onClick={() => setCopyModalOpen(true)}
                disabled={copyTargetProducts.length === 0}
                className="btn-primary min-h-[38px] px-3 text-xs whitespace-nowrap"
              >
                <Copy size={14} aria-hidden="true" />
                <span>Copy to Shop...</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleExportListings()}
              disabled={
                listingExportProgress !== null ||
                selectedCount === 0 ||
                selectedCount > LISTING_EXPORT_MAX_ROWS
              }
              aria-busy={listingExportProgress !== null}
              className="btn-secondary min-h-[38px] px-3 text-xs whitespace-nowrap"
            >
              {listingExportProgress !== null ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <Archive size={14} aria-hidden="true" />
              )}
              <span>{listingExportProgress ?? "Export (.zip)"}</span>
            </button>

            {activeStatus !== "trashed" && (
              <>
                <button
                  type="button"
                  onClick={() => void handleBulkSetListed(true)}
                  disabled={isBulkUpdatingListed}
                  className="btn-secondary min-h-[38px] px-3 text-xs whitespace-nowrap"
                >
                  <Check size={14} aria-hidden="true" />
                  <span>Mark Listed</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkSetListed(false)}
                  disabled={isBulkUpdatingListed}
                  className="btn-secondary min-h-[38px] px-3 text-xs whitespace-nowrap"
                >
                  <X size={14} aria-hidden="true" />
                  <span>Mark Unlisted</span>
                </button>
                {(() => {
                  const selectedActive = products.filter(
                    (p) => !p.trashed_at && selectedIds.includes(p.id)
                  );
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          kind: "bulk-trash",
                          products: selectedActive,
                        })
                      }
                      disabled={isBulkTrashing || selectedActive.length === 0}
                      className="btn-secondary min-h-[38px] px-3 text-xs text-danger-fg hover:bg-danger-bg whitespace-nowrap"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Trash ({selectedActive.length})</span>
                    </button>
                  );
                })()}
              </>
            )}

            {activeStatus === "trashed" && (() => {
              const selectedTrashed = products.filter(
                (p) => Boolean(p.trashed_at) && selectedIds.includes(p.id)
              );
              return (
                <>
                  <button
                    type="button"
                    onClick={() => void handleBulkSetTrashed(selectedTrashed, false)}
                    disabled={isBulkTrashing || selectedTrashed.length === 0}
                    className="btn-secondary min-h-[38px] px-3 text-xs whitespace-nowrap"
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    <span>Restore ({selectedTrashed.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        kind: "bulk-delete-forever",
                        products: selectedTrashed,
                      })
                    }
                    disabled={isBulkTrashing || selectedTrashed.length === 0}
                    className="btn-secondary min-h-[38px] px-3 text-xs text-danger-fg hover:bg-danger-bg whitespace-nowrap"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    <span>Delete forever ({selectedTrashed.length})</span>
                  </button>
                </>
              );
            })()}

            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((prev) => !prev)}
                aria-expanded={moreMenuOpen}
                aria-label="More batch actions"
                className="btn-secondary min-h-[38px] px-2.5 text-xs"
              >
                <MoreHorizontal size={15} aria-hidden="true" />
              </button>
              {moreMenuOpen && (
                <div className="absolute right-0 bottom-full z-40 mb-2 w-48 rounded-card border-2 border-line bg-card p-1.5 text-ink shadow-hard-md">
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      requestResetBuilt();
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
      )}

      {copySummary && (
        <CopyToShopSummaryBanner
          summary={copySummary}
          switching={isSwitchingShop}
          onDismiss={() => setCopySummary(null)}
          onSwitchShop={(summary) => {
            startShopSwitchTransition(async () => {
              try {
                await setActiveShop(summary.targetShopProfileId);
                setCopySummary(null);
                router.refresh();
              } catch (err) {
                console.error("Failed to switch active shop:", err);
                showToast({
                  tone: "error",
                  title: `Failed to switch to ${summary.targetShopName}`,
                  detail:
                    err instanceof Error ? err.message : "Please try again.",
                });
              }
            });
          }}
        />
      )}

      {/* Product Catalog: Calm Cards (Default) & Table View */}
      {viewMode === "cards" ? (
        <div className="flex flex-col gap-3">
          <span className="sr-only">LISTED</span>
          {filteredProducts.length === 0 ? (
            <div className="card p-10 text-center text-sm text-muted">
              No products found. Paste AliExpress URLs or drop raw supplier
              photos to begin.
            </div>
          ) : (
            filteredProducts.map((p) => {
              const isSelected = selectedIds.includes(p.id);
              const isTrashed = Boolean(p.trashed_at);
              const totalPhotos =
                p.imageCounts.main +
                p.imageCounts.variation +
                p.imageCounts.description;
              const uploadedScenes = sceneStatusMap[p.id]?.sceneCount ?? 0;
              const isScenesReady = p.edited_photos_ready || uploadedScenes > 0;
              const resolved = resolveListingPrice({
                quotationPrice: p.quotation_price,
                customListingPrice: p.custom_listing_price,
                markupMultiplier: activeShopPricing.markupMultiplier,
                rounding: activeShopPricing.rounding,
              });
              const formattedSell = resolved
                ? formatSellPriceDisplay(resolved.formatted)
                : null;

              return (
                <div
                  key={p.id}
                  className={`flex flex-wrap items-center justify-between gap-4 rounded-card p-3.5 transition ${
                    isSelected
                      ? "border-2 border-line bg-accent-soft shadow-hard-sm"
                      : "border border-hair bg-card hover:border-line"
                  }`}
                >
                  <div
                    className={`flex min-w-0 flex-1 items-center gap-3.5 ${
                      isTrashed ? "opacity-60" : ""
                    }`}
                  >
                    <SelectCheckbox
                      checked={isSelected}
                      onToggle={() => toggleSelect(p.id)}
                      label={`Select ${p.itemNumberFormatted}`}
                      className="shrink-0"
                    />

                    {p.thumbnailUrl ? (
                      <SupplierImage
                        src={p.thumbnailUrl}
                        alt=""
                        className="h-14 w-14 shrink-0 rounded-control border border-hair object-cover"
                      />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-control border border-hair bg-bg-2 font-mono text-xs">
                        IMG
                      </div>
                    )}

                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span className="font-mono font-bold text-ink">
                          {p.itemNumberFormatted}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          {totalPhotos} {totalPhotos === 1 ? "photo" : "photos"}
                        </span>
                        {renderAlsoInBadge(p.id)}
                        {p.source_url && (
                          <a
                            href={p.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-muted hover:text-ink hover:underline"
                            title="Open supplier link"
                          >
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </div>

                      <h3 className="font-display text-base font-bold leading-snug text-ink line-clamp-2">
                        {p.title || "Untitled Product"}
                      </h3>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {renderCopyStatusBadge(p.id)}
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                            isScenesReady
                              ? "bg-ok-bg text-ok-fg"
                              : "bg-bg-2 text-muted"
                          }`}
                        >
                          Scenes:{" "}
                          {isScenesReady
                            ? uploadedScenes > 0
                              ? `Ready (${uploadedScenes})`
                              : "Ready"
                            : "0 / 4"}
                        </span>
                        <span aria-hidden="true" className="text-muted">·</span>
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
                              onClick={() =>
                                void saveProductPriceField(
                                  p.id,
                                  "quotation_price",
                                  priceInput
                                )
                              }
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
                            className="whitespace-nowrap font-mono font-semibold text-accent-text hover:underline cursor-pointer"
                          >
                            {p.quotation_price ? `Cost: ${p.quotation_price}` : "+ Add Cost"}
                          </button>
                        )}

                        <span aria-hidden="true" className="text-muted">→</span>

                        {editingSellPriceId === p.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={sellPriceInput}
                              onChange={(e) => setSellPriceInput(e.target.value)}
                              className="w-20 rounded border border-line px-1.5 py-0.5 font-mono text-xs"
                              placeholder="Etsy price"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() =>
                                void saveProductPriceField(
                                  p.id,
                                  "custom_listing_price",
                                  sellPriceInput
                                )
                              }
                              className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold text-bg"
                            >
                              ✓
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingSellPriceId(null)}
                              className="text-xs text-muted"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSellPriceId(p.id);
                                setSellPriceInput(p.custom_listing_price || "");
                              }}
                              className="whitespace-nowrap font-mono font-bold text-ok-fg hover:underline cursor-pointer"
                            >
                              {formattedSell ? `Etsy: ${formattedSell}` : "+ Custom Sell"}
                            </button>
                            {resolved && (
                              <span
                                className={`rounded border border-line px-1.5 py-0.5 text-[10px] font-bold ${
                                  resolved.source === "custom"
                                    ? "bg-accent-soft text-ink"
                                    : "bg-bg-2 text-muted"
                                }`}
                              >
                                {resolved.source === "custom"
                                  ? "Custom"
                                  : formatAutoPriceBadge(
                                      activeShopPricing.markupMultiplier
                                    )}
                              </span>
                            )}
                            {resolved?.source === "custom" && (
                              <button
                                type="button"
                                onClick={() =>
                                  void saveProductPriceField(
                                    p.id,
                                    "custom_listing_price",
                                    null
                                  )
                                }
                                className="text-muted hover:text-ink"
                                title="Reset to Auto"
                                aria-label="Reset to Auto"
                              >
                                <RotateCcw size={12} />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Calm Right Actions (responsive on mobile & desktop) */}
                  <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
                    <SelectCheckbox
                      checked={isProductListed(p.status)}
                      disabled={isTrashed || pendingListedIds.has(p.id)}
                      onToggle={() => void handleToggleListed(p)}
                      label={`Mark ${p.itemNumberFormatted} listed`}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-control border px-3 text-xs font-semibold transition ${
                        isProductListed(p.status)
                          ? "border-line bg-ok-bg text-ok-fg"
                          : "border-hair bg-card text-ink hover:border-line"
                      }`}
                    >
                      <span>Posted on Etsy</span>
                    </SelectCheckbox>

                    <button
                      type="button"
                      onClick={() => setDetailsProductId(p.id)}
                      className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-control border border-hair bg-card px-3 text-xs font-semibold text-ink transition hover:border-line hover:bg-bg-2 whitespace-nowrap"
                      title="Inspect scraped details"
                    >
                      <Eye size={14} />
                      <span>Details</span>
                    </button>

                    <Link
                      href={`/studio/${p.id}`}
                      className="btn-primary min-h-[38px] px-4 text-xs whitespace-nowrap"
                      title="Open in Listing Notebook"
                    >
                      Open
                    </Link>

                    <button
                      type="button"
                      onClick={() =>
                        isTrashed
                          ? void handleToggleTrash(p)
                          : setConfirmState({ kind: "trash", product: p })
                      }
                      disabled={isTrashed && pendingTrashIds.has(p.id)}
                      className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1 rounded-control border border-hair bg-card px-2.5 text-xs text-muted transition hover:border-line hover:text-danger-fg"
                      title={isTrashed ? "Restore" : "Move to Trash"}
                      aria-label={isTrashed ? "Restore" : "Move to Trash"}
                    >
                      {isTrashed ? (
                        <>
                          <RotateCcw size={14} />
                          <span>Restore</span>
                        </>
                      ) : (
                        <Trash2 size={14} />
                      )}
                    </button>
                    {isTrashed && (
                      <button
                        type="button"
                        disabled={pendingTrashIds.has(p.id)}
                        onClick={() =>
                          setConfirmState({ kind: "delete-forever", product: p })
                        }
                        className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-control border border-hair bg-card px-2.5 text-xs text-danger-fg transition hover:border-line hover:bg-danger-bg"
                        title="Delete forever"
                        aria-label="Delete forever"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
      <div className="card overflow-hidden">
        {/* Desktop Table (Table View) */}
        <div className="overflow-x-auto">
          <table className="w-full table-auto border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-line bg-bg-2 text-xs font-semibold text-muted">
                <th className="w-9 px-2 py-2.5 text-center">
                  <SelectCheckbox
                    checked={allSelected}
                    onToggle={toggleSelectAll}
                    label="Select all products"
                    title="Select All"
                  />
                </th>
                <th className="px-2 py-2.5 font-mono whitespace-nowrap">#ITEM</th>
                <th className="px-2 py-2.5 min-w-0">PRODUCT / SOURCE</th>
                <th className="px-2 py-2.5 font-mono whitespace-nowrap">PHOTOS</th>
                <th className="px-2 py-2.5 whitespace-nowrap">COPY</th>
                <th className="px-2 py-2.5 whitespace-nowrap">SCENES</th>
                <th className="px-2 py-2.5 whitespace-nowrap">QUOTATION</th>
                <th className="px-2 py-2.5 whitespace-nowrap">SELL PRICE</th>
                <th className="px-2 py-2.5 text-center whitespace-nowrap">LISTED</th>
                <th className="px-2 py-2.5 text-right whitespace-nowrap">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-12 text-center text-muted">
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
                      } ${isTrashed ? "[&>td:not(:last-child)]:opacity-60" : ""}`}
                    >
                      {/* Checkbox */}
                      <td className="px-2 py-2.5 text-center">
                        <SelectCheckbox
                          checked={isSelected}
                          onToggle={() => toggleSelect(p.id)}
                          label={`Select ${p.itemNumberFormatted}`}
                        />
                      </td>

                      {/* Item # */}
                      <td className="px-2 py-2.5 font-mono font-bold text-ink whitespace-nowrap">
                        {p.itemNumberFormatted}
                      </td>

                      {/* Title + Thumbnail + Source */}
                      <td className={`px-2 py-2.5 ${isTrashed ? "w-full max-w-0" : "min-w-0"}`}>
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
                            {renderAlsoInBadge(p.id)}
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
                        {(() => {
                          const uploadedScenes = sceneStatusMap[p.id]?.sceneCount ?? 0;
                          const isScenesReady = p.edited_photos_ready || uploadedScenes > 0;
                          return (
                            <span
                              className={`chip border whitespace-nowrap ${
                                isScenesReady
                                  ? "border-line bg-ok-bg text-ok-fg font-semibold"
                                  : "bg-bg-2"
                              }`}
                            >
                              {isScenesReady
                                ? uploadedScenes > 0
                                  ? `Ready (${uploadedScenes})`
                                  : "Ready"
                                : "0 / 4"}
                            </span>
                          );
                        })()}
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
                              onClick={() =>
                                void saveProductPriceField(
                                  p.id,
                                  "quotation_price",
                                  priceInput
                                )
                              }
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

                      {/* Sell Price (Auto or Custom Override) */}
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        {(() => {
                          const resolved = resolveListingPrice({
                            quotationPrice: p.quotation_price,
                            customListingPrice: p.custom_listing_price,
                            markupMultiplier: activeShopPricing.markupMultiplier,
                            rounding: activeShopPricing.rounding,
                          });
                          if (editingSellPriceId === p.id) {
                            return (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={sellPriceInput}
                                  onChange={(e) => setSellPriceInput(e.target.value)}
                                  className="w-20 rounded border border-line px-1.5 py-0.5 text-xs font-mono"
                                  placeholder="Sell price"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void saveProductPriceField(
                                      p.id,
                                      "custom_listing_price",
                                      sellPriceInput
                                    )
                                  }
                                  className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold text-bg"
                                >
                                  ✓
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingSellPriceId(null)}
                                  className="text-xs text-muted"
                                >
                                  ✕
                                </button>
                              </div>
                            );
                          }
                          const formattedSell = resolved
                            ? formatSellPriceDisplay(resolved.formatted)
                            : null;
                          return (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSellPriceId(p.id);
                                  setSellPriceInput(p.custom_listing_price || "");
                                }}
                                className="whitespace-nowrap font-mono text-xs font-semibold text-ink hover:underline"
                                title={
                                  resolved
                                    ? "Click to set a custom sell price override"
                                    : "Set custom sell price"
                                }
                              >
                                {formattedSell || "+ Custom"}
                              </button>
                              {resolved && (
                                <span
                                  className={`rounded border border-line px-1.5 py-0.5 text-[10px] font-bold ${
                                    resolved.source === "custom"
                                      ? "bg-accent-soft text-ink"
                                      : "bg-bg-2 text-muted"
                                  }`}
                                >
                                  {resolved.source === "custom"
                                    ? "Custom"
                                    : formatAutoPriceBadge(
                                        activeShopPricing.markupMultiplier
                                      )}
                                </span>
                              )}
                              {resolved?.source === "custom" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void saveProductPriceField(
                                      p.id,
                                      "custom_listing_price",
                                      null
                                    )
                                  }
                                  className="text-muted hover:text-ink"
                                  title="Reset to Auto"
                                  aria-label="Reset to Auto"
                                >
                                  <RotateCcw size={12} />
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* Listed */}
                      <td className="px-2 py-2.5 text-center">
                        <SelectCheckbox
                          checked={isProductListed(p.status)}
                          disabled={isTrashed || pendingListedIds.has(p.id)}
                          onToggle={() => void handleToggleListed(p)}
                          label={`Mark ${p.itemNumberFormatted} listed`}
                          title={
                            isTrashed
                              ? "Restore from Trash to change listed status"
                              : isProductListed(p.status)
                                ? "Marked listed on Etsy — click to unmark"
                                : "Mark listed on Etsy"
                          }
                          className={
                            isProductListed(p.status) ? "text-ok-fg" : ""
                          }
                        />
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
                            type="button"
                            onClick={() =>
                              isTrashed
                                ? void handleToggleTrash(p)
                                : setConfirmState({ kind: "trash", product: p })
                            }
                            disabled={isTrashed && pendingTrashIds.has(p.id)}
                            className={`btn-secondary min-h-[30px] ${
                              isTrashed
                                ? "whitespace-nowrap px-2 py-1 text-xs"
                                : "shrink-0 p-1.5 text-muted hover:text-danger-fg"
                            }`}
                            title={isTrashed ? "Restore" : "Move to Trash"}
                            aria-label={isTrashed ? "Restore" : "Move to Trash"}
                          >
                            {isTrashed ? (
                              <>
                                <RotateCcw size={13} />
                                <span>Restore</span>
                              </>
                            ) : (
                              <Trash2 size={14} />
                            )}
                          </button>
                          {isTrashed && (
                            <button
                              type="button"
                              disabled={pendingTrashIds.has(p.id)}
                              onClick={() =>
                                setConfirmState({ kind: "delete-forever", product: p })
                              }
                              className="btn-secondary min-h-[30px] shrink-0 p-1.5 text-muted hover:text-danger-fg"
                              title="Delete forever"
                              aria-label="Delete forever"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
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
      )}

      {detailsProductId && (
        <ScrapedDetailsModal
          isOpen={Boolean(detailsProductId)}
          onClose={() => setDetailsProductId(null)}
          workspaceId={workspaceId}
          productId={detailsProductId}
          initialTitle={
            products.find((p) => p.id === detailsProductId)?.title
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
        products={products}
        cloudAutoBuildByProduct={cloudAutoBuildMap}
        onInspectProduct={(productId) => {
          setBatchModalOpen(false);
          setOpenedFromBatch(true);
          setFlowModalProductId(productId);
        }}
        onCancelJob={handleCancelJob}
        onCancelAllQueued={handleCancelAllQueued}
        cancellingAllQueued={isCancellingAllQueued}
        onRetryJob={handleRetryJob}
        onClearHistory={handleClearQueueHistory}
        clearingHistory={isClearingHistory}
      />

      <BatchSceneUploadModal
        open={batchUploadModalOpen}
        onClose={() => {
          setBatchUploadModalOpen(false);
          startTransition(() => {
            router.refresh();
          });
        }}
        workspaceId={workspaceId}
        products={
          selectedIds.length > 0
            ? products
                .filter((p) => !p.trashed_at && selectedIds.includes(p.id))
                .sort((a, b) => a.item_number - b.item_number)
            : needsImagesProducts
        }
        sceneStatusMap={sceneStatusMap}
        onProductUploaded={(productId, addedCount) => {
          setSceneStatusMap((prev) => {
            const current = prev[productId] ?? {
              hasPromptPack: true,
              sceneCount: 0,
            };
            return {
              ...prev,
              [productId]: {
                ...current,
                sceneCount: current.sceneCount + addedCount,
              },
            };
          });
          setProducts((prev) =>
            prev.map((item) =>
              item.id === productId
                ? { ...item, edited_photos_ready: true }
                : item
            )
          );
        }}
      />

      <ConfirmDialog
        open={confirmState !== null}
        title={
          confirmState?.kind === "reset"
            ? "Reset built records?"
            : confirmState?.kind === "bulk-delete-forever"
              ? `Delete ${confirmState.products.length} listing(s) forever?`
              : confirmState?.kind === "bulk-trash"
                ? `Move ${confirmState.products.length} listing(s) to Trash?`
                : confirmState?.kind === "delete-forever"
                  ? "Delete forever?"
                  : "Move listing to Trash?"
        }
        description={
          confirmState?.kind === "reset"
            ? `Reset built drafts/versions, jobs, and scenes for ${confirmState.scopeLabel}? Scene images are deleted permanently. Scraped products and supplier photos are kept.`
            : confirmState?.kind === "bulk-delete-forever"
              ? `Permanently delete ${confirmState.products.length} selected listing(s) and all their photos and scenes? This can't be undone.`
              : confirmState?.kind === "bulk-trash"
                ? `Move ${confirmState.products.length} selected listing(s) to Trash? You can restore them for ${TRASH_RETENTION_DAYS} days. After that they are deleted for good, with their photos.`
                : confirmState?.kind === "delete-forever"
                  ? `Permanently delete "${(confirmState.product.title || "this listing").slice(0, 72)}" and all its photos and scenes? This can't be undone.`
                  : confirmState?.kind === "trash"
                    ? `Move "${(confirmState.product.title || "this listing").slice(0, 72)}" to Trash? You can restore it for ${TRASH_RETENTION_DAYS} days. After that it is deleted for good, with its photos.`
                    : ""
        }
        confirmLabel={
          confirmState?.kind === "reset"
            ? "Reset Built"
            : confirmState?.kind === "bulk-delete-forever"
              ? `Delete ${confirmState.products.length} forever`
              : confirmState?.kind === "bulk-trash"
                ? `Move ${confirmState.products.length} to Trash`
                : confirmState?.kind === "delete-forever"
                  ? "Delete forever"
                  : "Move to Trash"
        }
        tone="danger"
        pending={isResetting || isDeletingForever || isBulkTrashing}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          if (confirmState.kind === "trash") {
            const target = confirmState.product;
            setConfirmState(null);
            void handleToggleTrash(target);
            return;
          }
          if (confirmState.kind === "bulk-trash") {
            const targets = confirmState.products;
            setConfirmState(null);
            void handleBulkSetTrashed(targets, true);
            return;
          }
          if (confirmState.kind === "bulk-delete-forever") {
            await handleBulkDeleteForever(confirmState.products);
          } else if (confirmState.kind === "delete-forever") {
            await handleDeleteForever(confirmState.product);
          } else {
            await executeResetBuilt();
          }
          setConfirmState(null);
        }}
      />

      <CopyToShopModal
        open={copyModalOpen}
        onClose={() => setCopyModalOpen(false)}
        workspaceId={workspaceId}
        currentShopId={shopProfileId}
        shopProfiles={shopProfiles}
        products={copyTargetProducts.map((p) => ({
          id: p.id,
          title: p.title,
          itemNumberFormatted: p.itemNumberFormatted,
        }))}
        copywritingMode={copywritingMode}
        creditBalance={creditBalance}
        copyCreditsPerProduct={cloudCopyCreditsPerProduct}
        scenePromptCreditsPerProduct={cloudScenePromptCreditsPerProduct}
        onCompleted={(summary) => {
          setCopySummary(summary);
          setSelectedIds([]);
          if (
            summary.queuedCopywritingCount > 0 ||
            summary.queuedFlowPromptsCount > 0
          ) {
            void pollJobs();
          }
          startTransition(() => {
            router.refresh();
          });
        }}
      />

      <CatalogActivityToast
        toast={activityToast}
        onDismiss={dismissActivityToast}
      />
    </div>
  );
}
