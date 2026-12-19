"use client";

import { useEffect, useMemo, useState } from "react";
import {
  X,
  Check,
  AlertTriangle,
  Ban,
  Clock,
  Loader2,
  ArrowRight,
  Layers,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { JobRecord } from "@/services/copywriting-service";
import type { ProductWithDetails } from "@/services/ingest-service";
import { parseProgressMessage } from "@/lib/copywriting/cli-logs";
import { SupplierImage } from "@/components/supplier-image";

export interface CloudAutoBuildItemState {
  productId: string;
  status: "queued" | "processing" | "completed" | "failed";
  step: "queued" | "copy" | "prompts" | "images" | "done" | "error";
  trackLabel?: "SCENES" | "FLOW PACK";
  message: string;
  completedImages?: number;
  totalImages?: number;
  progressPercent: number;
  error?: string | null;
  updatedAt: number;
}

export interface BatchQueueModalProps {
  open: boolean;
  onClose: () => void;
  jobs: JobRecord[];
  products: ProductWithDetails[];
  cloudAutoBuildByProduct?: Record<string, CloudAutoBuildItemState>;
  onInspectProduct: (productId: string) => void;
  onCancelJob?: (jobId: string) => void | Promise<void>;
  onCancelAllQueued?: () => void | Promise<void>;
  cancellingAllQueued?: boolean;
  onRetryJob?: (job: JobRecord) => void | Promise<void>;
  onClearHistory?: () => void | Promise<void>;
  clearingHistory?: boolean;
}

type BatchFilter = "all" | "active" | "completed" | "failed";
type KindFilter = "all" | "copy" | "i2i" | "scenes";

interface ProductQueueGroup {
  productId: string;
  product: ProductWithDetails | null;
  copyJob: JobRecord | null;
  i2iJob: JobRecord | null;
  scenesBuild: CloudAutoBuildItemState | null;
  sortRank: number;
  latestCreatedAt: number;
}

function matchesStatusFilter(
  status: JobRecord["status"] | CloudAutoBuildItemState["status"],
  filter: BatchFilter
): boolean {
  if (filter === "active") {
    return status === "queued" || status === "processing";
  }
  if (filter === "completed") {
    return status === "completed";
  }
  if (filter === "failed") {
    return status === "failed";
  }
  return true;
}

function getStatusSortRank(status: JobRecord["status"]): number {
  switch (status) {
    case "processing":
      return 0;
    case "queued":
      return 1;
    case "failed":
      return 2;
    case "cancelled":
      return 3;
    case "completed":
      return 4;
    default:
      return 5;
  }
}

function formatStageLabel(stage: string | null): string {
  switch (stage) {
    case "queued":
      return "Queued";
    case "claimed":
      return "Claimed";
    case "context":
      return "Context & Specs";
    case "evidence":
      return "48-Tile Sharp Sheet";
    case "synthesis":
      return "AI Vision & Fact-Check";
    case "validation":
      return "Etsy Validator";
    case "completed":
      return "Draft Saved";
    default:
      return stage ? stage : "Waiting";
  }
}

export function BatchQueueModal({
  open,
  onClose,
  jobs,
  products,
  cloudAutoBuildByProduct = {},
  onInspectProduct,
  onCancelJob,
  onCancelAllQueued,
  cancellingAllQueued = false,
  onRetryJob,
  onClearHistory,
  clearingHistory = false,
}: BatchQueueModalProps) {
  const [filter, setFilter] = useState<BatchFilter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const productMap = useMemo(() => {
    const map = new Map<string, ProductWithDetails>();
    for (const product of products) {
      map.set(product.id, product);
    }
    return map;
  }, [products]);

  const { allJobs, allSceneBuilds, productGroups } = useMemo(() => {
    const latestByKey = new Map<string, JobRecord>();
    for (const job of jobs) {
      if (
        job.kind !== "copywriting.create" &&
        job.kind !== "copywriting.tweak" &&
        job.kind !== "scene.prompts"
      ) {
        continue;
      }
      const kindKey = job.kind === "scene.prompts" ? "i2i" : "copy";
      const key = `${job.product_id}:${kindKey}`;
      const existing = latestByKey.get(key);
      if (
        !existing ||
        new Date(job.created_at).getTime() >
          new Date(existing.created_at).getTime()
      ) {
        latestByKey.set(key, job);
      }
    }

    const dedupedJobs = Array.from(latestByKey.values());
    const groupsMap = new Map<string, ProductQueueGroup>();

    for (const job of dedupedJobs) {
      const createdAt = new Date(job.created_at).getTime();
      const rank = getStatusSortRank(job.status);
      const existingGroup = groupsMap.get(job.product_id);
      if (!existingGroup) {
        groupsMap.set(job.product_id, {
          productId: job.product_id,
          product: productMap.get(job.product_id) ?? null,
          copyJob: job.kind === "scene.prompts" ? null : job,
          i2iJob: job.kind === "scene.prompts" ? job : null,
          scenesBuild: null,
          sortRank: rank,
          latestCreatedAt: createdAt,
        });
      } else {
        if (job.kind === "scene.prompts") {
          existingGroup.i2iJob = job;
        } else {
          existingGroup.copyJob = job;
        }
        existingGroup.sortRank = Math.min(existingGroup.sortRank, rank);
        existingGroup.latestCreatedAt = Math.max(
          existingGroup.latestCreatedAt,
          createdAt
        );
      }
    }

    const sceneBuilds = Object.values(cloudAutoBuildByProduct);
    for (const build of sceneBuilds) {
      const rank = getStatusSortRank(build.status);
      const existingGroup = groupsMap.get(build.productId);
      if (!existingGroup) {
        groupsMap.set(build.productId, {
          productId: build.productId,
          product: productMap.get(build.productId) ?? null,
          copyJob: null,
          i2iJob: null,
          scenesBuild: build,
          sortRank: rank,
          latestCreatedAt: build.updatedAt,
        });
      } else {
        existingGroup.scenesBuild = build;
        existingGroup.sortRank = Math.min(existingGroup.sortRank, rank);
        existingGroup.latestCreatedAt = Math.max(
          existingGroup.latestCreatedAt,
          build.updatedAt
        );
      }
    }

    const groups = Array.from(groupsMap.values()).sort((a, b) => {
      if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank;
      return b.latestCreatedAt - a.latestCreatedAt;
    });

    return { allJobs: dedupedJobs, allSceneBuilds: sceneBuilds, productGroups: groups };
  }, [jobs, cloudAutoBuildByProduct, productMap]);

  const counts = useMemo(() => {
    let queued = 0;
    let queuedJobs = 0;
    let running = 0;
    let completed = 0;
    let failed = 0;
    let cancelled = 0;
    let copyCount = 0;
    let i2iCount = 0;
    let scenesCount = 0;
    let progressSum = 0;

    for (const job of allJobs) {
      if (job.kind === "scene.prompts") i2iCount++;
      else copyCount++;

      if (job.status === "queued") {
        queued++;
        queuedJobs++;
      }
      else if (job.status === "processing") running++;
      else if (job.status === "completed") completed++;
      else if (job.status === "failed") failed++;
      else if (job.status === "cancelled") cancelled++;

      const pct =
        job.status === "completed"
          ? 100
          : Math.max(0, Math.min(100, job.progress_percent ?? 0));
      progressSum += pct;
    }

    for (const build of allSceneBuilds) {
      scenesCount++;
      if (build.status === "queued") queued++;
      else if (build.status === "processing") running++;
      else if (build.status === "completed") completed++;
      else if (build.status === "failed") failed++;

      const pct =
        build.status === "completed"
          ? 100
          : Math.max(0, Math.min(100, build.progressPercent ?? 0));
      progressSum += pct;
    }

    const total = allJobs.length + allSceneBuilds.length;
    const overallPercent = total > 0 ? Math.round(progressSum / total) : 0;

    return {
      listings: productGroups.length,
      total,
      queued,
      queuedJobs,
      running,
      active: queued + running,
      completed,
      failed,
      cancelled,
      copyCount,
      i2iCount,
      scenesCount,
      overallPercent,
    };
  }, [allJobs, allSceneBuilds, productGroups.length]);

  const filteredGroups = useMemo(() => {
    return productGroups
      .map((group) => {
        const copyVisible =
          group.copyJob &&
          (kindFilter === "all" || kindFilter === "copy") &&
          matchesStatusFilter(group.copyJob.status, filter)
            ? group.copyJob
            : null;
        const i2iVisible =
          group.i2iJob &&
          (kindFilter === "all" || kindFilter === "i2i") &&
          matchesStatusFilter(group.i2iJob.status, filter)
            ? group.i2iJob
            : null;
        const scenesVisible =
          group.scenesBuild &&
          (kindFilter === "all" || kindFilter === "scenes") &&
          matchesStatusFilter(group.scenesBuild.status, filter)
            ? group.scenesBuild
            : null;
        return { group, copyVisible, i2iVisible, scenesVisible };
      })
      .filter((entry) =>
        Boolean(entry.copyVisible || entry.i2iVisible || entry.scenesVisible)
      );
  }, [productGroups, filter, kindFilter]);

  if (!open) return null;

  async function handleCancel(jobId: string) {
    if (!onCancelJob || cancellingJobId) return;
    setCancellingJobId(jobId);
    try {
      await onCancelJob(jobId);
    } finally {
      setCancellingJobId(null);
    }
  }

  async function handleRetry(job: JobRecord) {
    if (!onRetryJob || retryingJobId) return;
    setRetryingJobId(job.id);
    try {
      await onRetryJob(job);
    } finally {
      setRetryingJobId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-queue-modal-title"
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] border-2 border-line bg-card rounded-card shadow-hard-lg flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line bg-bg-2 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-control border-2 border-line bg-accent text-accent-on shadow-hard-xs">
              <Layers size={16} />
            </span>
            <div>
              <h2
                id="batch-queue-modal-title"
                className="font-display text-base font-extrabold text-ink leading-tight"
              >
                Batch Queue Overview
              </h2>
              <p className="font-mono text-[11px] text-muted">
                {counts.listings} {counts.listings === 1 ? "listing" : "listings"} · {counts.total} {counts.total === 1 ? "job" : "jobs"} in queue · click Inspect flow for stage details
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onCancelAllQueued && counts.queuedJobs > 0 && (
              <button
                type="button"
                disabled={cancellingAllQueued}
                onClick={() => void onCancelAllQueued()}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control border-2 border-line bg-danger-bg px-2.5 text-xs font-semibold text-danger-fg shadow-hard-xs hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {cancellingAllQueued ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Ban size={13} aria-hidden="true" />
                )}
                <span>
                  {cancellingAllQueued
                    ? "Cancelling..."
                    : `Cancel all queued (${counts.queuedJobs})`}
                </span>
              </button>
            )}

            {onClearHistory &&
              counts.completed + counts.failed + counts.cancelled > 0 && (
                <button
                  type="button"
                  disabled={clearingHistory}
                  onClick={() => void onClearHistory()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control border-2 border-line bg-card px-2.5 text-xs font-semibold text-ink shadow-hard-xs hover:bg-danger-bg hover:text-danger-fg disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {clearingHistory ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 size={13} aria-hidden="true" />
                  )}
                  <span>{clearingHistory ? "Clearing..." : "Clear history"}</span>
                </button>
              )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close batch queue modal"
              className="inline-flex items-center justify-center h-8 w-8 rounded-control border-2 border-line bg-card text-ink hover:bg-bg-2 shadow-hard-xs cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Summary Bar & Filters */}
        <div className="border-b-2 border-line bg-bg p-5 space-y-3.5">
          {/* Overall Progress */}
          <div className="rounded-control border-2 border-line bg-card p-3.5 space-y-2.5 shadow-hard-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-muted">
                Overall Batch Progress
              </span>
              <span className="font-display text-lg font-extrabold text-ink">
                {counts.overallPercent}%
              </span>
            </div>

            <div className="h-2.5 w-full rounded-full border-2 border-line bg-bg-2 overflow-hidden">
              <div
                className="h-full bg-accent transition-all duration-300"
                style={{ width: `${counts.overallPercent}%` }}
              />
            </div>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: "all", label: "All", count: counts.total },
                  {
                    key: "active",
                    label: "Pending / Running",
                    count: counts.active,
                  },
                  {
                    key: "completed",
                    label: "Completed",
                    count: counts.completed,
                  },
                  { key: "failed", label: "Failed", count: counts.failed },
                ] as const
              ).map((pill) => {
                const isActive = filter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setFilter(pill.key)}
                    className={`inline-flex items-center gap-1.5 rounded-full border-2 border-line px-3 py-1 font-mono text-xs font-bold transition cursor-pointer ${
                      isActive
                        ? "bg-ink text-bg shadow-hard-xs"
                        : "bg-card text-ink hover:bg-bg-2"
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                        isActive ? "bg-accent text-accent-on" : "bg-bg-2 text-muted"
                      }`}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Kind Segmented Filter (All / Copy / I2I / Scenes) */}
            <div className="inline-flex rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs">
              {(
                [
                  { key: "all", label: "All Types", activeClass: "bg-ink text-bg" },
                  { key: "copy", label: `Copy (${counts.copyCount})`, activeClass: "bg-info-fg text-info-bg" },
                  { key: "i2i", label: `I2I (${counts.i2iCount})`, activeClass: "bg-accent text-accent-on" },
                  ...(counts.scenesCount > 0
                    ? [
                        {
                          key: "scenes" as const,
                          label: `Scenes (${counts.scenesCount})`,
                          activeClass: "bg-accent text-accent-on",
                        },
                      ]
                    : []),
                ] as const
              ).map((tab, idx) => {
                const isActive = kindFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setKindFilter(tab.key)}
                    className={`px-2.5 py-1 font-mono text-[11px] font-bold transition cursor-pointer ${
                      idx > 0 ? "border-l-2 border-line" : ""
                    } ${
                      isActive ? tab.activeClass : "bg-card text-ink hover:bg-bg-2"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Scrollable Grouped Job List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-card">
          {filteredGroups.length === 0 ? (
            <div className="rounded-control border-2 border-dashed border-line bg-bg-2 p-10 text-center">
              <p className="font-display text-sm font-bold text-ink">
                {counts.total === 0
                  ? "No jobs in queue yet"
                  : "No jobs match this filter"}
              </p>
              <p className="mt-1 font-mono text-xs text-muted">
                {counts.total === 0
                  ? "Select products in the catalog and click Copy + I2I ($0) to start."
                  : "Try switching filter pills above to inspect other jobs."}
              </p>
            </div>
          ) : (
            filteredGroups.map(({ group, copyVisible, i2iVisible, scenesVisible }) => {
              const tracks = [copyVisible, i2iVisible].filter(
                (j): j is JobRecord => Boolean(j)
              );

              return (
                <div
                  key={group.productId}
                  className="rounded-control border-2 border-line bg-bg-2 p-3.5 shadow-hard-xs space-y-2.5"
                >
                  {/* Product Header Row */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      {group.product?.thumbnailUrl ? (
                        <SupplierImage
                          src={group.product.thumbnailUrl}
                          alt=""
                          className="h-10 w-10 shrink-0 rounded-lg border-2 border-line object-cover"
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-line bg-card font-mono text-[10px] font-bold text-muted">
                          IMG
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-ink shrink-0">
                            {group.product?.itemNumberFormatted ?? "#---"}
                          </span>
                          <span className="truncate font-display text-sm font-bold text-ink">
                            {group.product?.title || "Untitled Product"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onInspectProduct(group.productId)}
                      className="inline-flex shrink-0 items-center gap-1.5 h-8 px-3 rounded-control border-2 border-line bg-card text-ink font-display text-xs font-bold shadow-hard-xs hover:bg-accent hover:text-accent-on transition whitespace-nowrap cursor-pointer"
                    >
                      <span>Inspect flow</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>

                  {/* Sub-tracks (COPY / I2I) */}
                  <div className="rounded-control border border-line/25 bg-card divide-y divide-hair overflow-hidden">
                    {tracks.map((job) => {
                      const isI2I = job.kind === "scene.prompts";
                      const pct =
                        job.status === "completed"
                          ? 100
                          : Math.max(0, Math.min(100, job.progress_percent ?? 0));
                      const isQueued = job.status === "queued";
                      const isRunning = job.status === "processing";
                      const isCompleted = job.status === "completed";
                      const isFailed = job.status === "failed";
                      const canCancel = Boolean(onCancelJob) && (isQueued || isRunning);
                      const canRetry = Boolean(onRetryJob) && isFailed;

                      const badgeClass = isCompleted
                        ? "bg-ok-bg text-ok-fg border-line"
                        : isRunning || isQueued
                        ? "bg-warn-bg text-warn-fg border-line"
                        : isFailed
                        ? "bg-danger-bg text-danger-fg border-line"
                        : "bg-bg-2 text-muted border-line";

                      const statusText = isCompleted
                        ? "Done"
                        : isRunning
                        ? `Running ${pct}%`
                        : isQueued
                        ? "Queued"
                        : isFailed
                        ? "Failed"
                        : "Cancelled";

                      const kindBadgeClass = isI2I
                        ? "bg-accent-soft text-accent-text border-line"
                        : "bg-info-bg text-info-fg border-line";

                      return (
                        <div key={job.id} className="px-3 py-2 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <span
                                className={`inline-flex shrink-0 items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-extrabold uppercase tracking-wide ${kindBadgeClass}`}
                              >
                                {isI2I ? "I2I" : "COPY"}
                              </span>

                              <span
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${badgeClass}`}
                              >
                                {isCompleted ? (
                                  <Check size={10} className="stroke-[3]" />
                                ) : isRunning ? (
                                  <Loader2 size={10} className="animate-spin" />
                                ) : isQueued ? (
                                  <Clock size={10} />
                                ) : isFailed ? (
                                  <AlertTriangle size={10} />
                                ) : (
                                  <Ban size={10} />
                                )}
                                <span>{statusText}</span>
                              </span>

                              <span
                                className="min-w-0 truncate font-mono text-[11px] text-muted"
                                title={job.error ?? undefined}
                              >
                                {job.error
                                  ? `Error: ${job.error}`
                                  : parseProgressMessage(job.progress_message).summary ||
                                    formatStageLabel(job.progress_stage)}
                              </span>
                            </div>

                            {canCancel && (
                              <button
                                type="button"
                                onClick={() => handleCancel(job.id)}
                                disabled={cancellingJobId === job.id}
                                className="inline-flex shrink-0 items-center gap-1 h-7 px-2.5 rounded-control border border-line bg-danger-bg text-danger-fg font-display text-[11px] font-bold hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                              >
                                <Ban size={11} />
                                <span>
                                  {cancellingJobId === job.id ? "Cancelling..." : "Cancel"}
                                </span>
                              </button>
                            )}

                            {canRetry && (
                              <button
                                type="button"
                                onClick={() => handleRetry(job)}
                                disabled={retryingJobId === job.id}
                                className="inline-flex shrink-0 items-center gap-1 h-7 px-2.5 rounded-control border border-line bg-card text-ink font-display text-[11px] font-bold shadow-hard-xs hover:bg-bg disabled:opacity-50 whitespace-nowrap cursor-pointer"
                              >
                                <RotateCcw size={11} />
                                <span>{retryingJobId === job.id ? "Retrying..." : "Retry"}</span>
                              </button>
                            )}
                          </div>

                          {isRunning && (
                            <div className="h-1.5 w-full rounded-full border border-line bg-bg-2 overflow-hidden">
                              <div
                                className="h-full bg-accent transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {scenesVisible && (() => {
                      const pct =
                        scenesVisible.status === "completed"
                          ? 100
                          : Math.max(
                              0,
                              Math.min(100, scenesVisible.progressPercent ?? 0)
                            );
                      const isQueued = scenesVisible.status === "queued";
                      const isRunning = scenesVisible.status === "processing";
                      const isCompleted = scenesVisible.status === "completed";
                      const isFailed = scenesVisible.status === "failed";

                      const badgeClass = isCompleted
                        ? "bg-ok-bg text-ok-fg border-line"
                        : isRunning || isQueued
                        ? "bg-warn-bg text-warn-fg border-line"
                        : "bg-danger-bg text-danger-fg border-line";

                      const statusText = isCompleted
                        ? "Done"
                        : isRunning
                        ? `Running ${pct}%`
                        : isQueued
                        ? "Queued"
                        : "Failed";

                      return (
                        <div className="px-3 py-2 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <span className="inline-flex shrink-0 items-center justify-center rounded border border-line bg-accent px-1.5 py-0.5 font-mono text-[10px] font-extrabold uppercase tracking-wide text-accent-on">
                                {scenesVisible.trackLabel ?? "SCENES"}
                              </span>

                              <span
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${badgeClass}`}
                              >
                                {isCompleted ? (
                                  <Check size={10} className="stroke-[3]" />
                                ) : isRunning ? (
                                  <Loader2 size={10} className="animate-spin" />
                                ) : isQueued ? (
                                  <Clock size={10} />
                                ) : (
                                  <AlertTriangle size={10} />
                                )}
                                <span>{statusText}</span>
                              </span>

                              <span
                                className="min-w-0 truncate font-mono text-[11px] text-muted"
                                title={scenesVisible.error ?? undefined}
                              >
                                {scenesVisible.error
                                  ? `Error: ${scenesVisible.error}`
                                  : scenesVisible.message}
                              </span>
                            </div>
                          </div>

                          {isRunning && (
                            <div className="h-1.5 w-full rounded-full border border-line bg-bg-2 overflow-hidden">
                              <div
                                className="h-full bg-accent transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t-2 border-line bg-bg-2 px-5 py-3.5">
          <span className="font-mono text-[11px] text-muted">
            {counts.active > 0
              ? `${counts.active} active job(s) · auto-refreshing`
              : "Queue idle"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center h-9 px-4 rounded-control border-2 border-line bg-card text-ink font-display text-xs font-bold shadow-hard-xs hover:bg-bg whitespace-nowrap cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
