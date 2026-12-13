"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  X,
  Check,
  AlertTriangle,
  Ban,
  Clock,
  FileSearch,
  Grid,
  Sparkles,
  ShieldCheck,
  Terminal,
  RotateCcw,
  Image as ImageIcon,
  BookOpen,
  CheckCircle2,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  GitBranch,
} from "lucide-react";
import type { JobRecord } from "@/services/copywriting-service";
import { JOB_PROGRESS_MILESTONES } from "@/lib/domain/contracts";
import { parseProgressMessage } from "@/lib/copywriting/cli-logs";
import { useWorkerPresence } from "@/hooks/use-worker-presence";
import { isQueuedWithoutWorker } from "@/lib/worker-presence";
import { WorkerNudge, WorkerPresenceBadge } from "./worker-presence-badge";

export interface CopywriterFlowTelemetry {
  imageCount?: number;
  printedFactsCount?: number;
  conflictsCount?: number;
  titleLength?: number;
  tagsCount?: number;
}

export interface CopywriterFlowModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  job: JobRecord | null;
  copywritingMode: "cli_queue" | "direct_api";
  onJobUpdated?: (job: JobRecord) => void;
  onBackToBatch?: () => void;
  telemetry?: CopywriterFlowTelemetry;
}

type StepState = "completed" | "active" | "failed" | "cancelled" | "pending";
type EdgeState = "completed" | "active" | "failed" | "pending";

interface PipelineStep {
  id: string;
  number: number;
  label: string;
  description: string;
  stages: string[];
  minPercent: number;
  icon: typeof Clock;
}

const PIPELINE_STEPS: PipelineStep[] = [
  {
    id: "queued-claimed",
    number: 1,
    label: "Queued / Claimed",
    description: `${JOB_PROGRESS_MILESTONES.queued.message} ${JOB_PROGRESS_MILESTONES.claimed.message}`,
    stages: ["queued", "claimed"],
    minPercent: 0,
    icon: Clock,
  },
  {
    id: "context",
    number: 2,
    label: "Context & Specs",
    description: JOB_PROGRESS_MILESTONES.context.message,
    stages: ["context"],
    minPercent: 15,
    icon: FileSearch,
  },
  {
    id: "evidence",
    number: 3,
    label: "48-Tile Sharp Sheet",
    description: JOB_PROGRESS_MILESTONES.evidence.message,
    stages: ["evidence"],
    minPercent: 35,
    icon: Grid,
  },
  {
    id: "synthesis",
    number: 4,
    label: "AI Vision & Fact-Check",
    description: JOB_PROGRESS_MILESTONES.synthesis.message,
    stages: ["synthesis"],
    minPercent: 65,
    icon: Sparkles,
  },
  {
    id: "validation",
    number: 5,
    label: "Etsy Validator",
    description: JOB_PROGRESS_MILESTONES.validation.message,
    stages: ["validation"],
    minPercent: 85,
    icon: ShieldCheck,
  },
  {
    id: "completed",
    number: 6,
    label: "Draft Saved",
    description: JOB_PROGRESS_MILESTONES.completed.message,
    stages: ["completed"],
    minPercent: 100,
    icon: CheckCircle2,
  },
];

function resolveActiveStepIndex(job: JobRecord): number {
  const stage = job.progress_stage;
  if (stage) {
    const byStage = PIPELINE_STEPS.findIndex((step) =>
      step.stages.includes(stage)
    );
    if (byStage !== -1) return byStage;
  }

  const percent = job.progress_percent ?? 0;
  for (let i = PIPELINE_STEPS.length - 1; i >= 0; i--) {
    if (percent >= PIPELINE_STEPS[i].minPercent) {
      return i;
    }
  }
  return 0;
}

function getStepState(job: JobRecord | null, idx: number): StepState {
  if (!job) return "pending";
  if (job.status === "completed") return "completed";

  const activeIdx = resolveActiveStepIndex(job);
  if (idx < activeIdx) return "completed";
  if (idx === activeIdx) {
    if (job.status === "failed") return "failed";
    if (job.status === "cancelled") return "cancelled";
    return "active";
  }
  return "pending";
}

function getEdgeState(job: JobRecord | null, targetIdx: number): EdgeState {
  if (!job) return "pending";
  if (job.status === "completed") return "completed";

  const targetState = getStepState(job, targetIdx);
  if (targetState === "completed") return "completed";
  if (targetState === "active") return "active";
  if (targetState === "failed") return "failed";
  return "pending";
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function HorizontalEdge({ state }: { state: EdgeState }) {
  const strokeColor =
    state === "active"
      ? "var(--accent)"
      : state === "completed"
      ? "var(--ok-fg)"
      : state === "failed"
      ? "var(--danger-fg)"
      : "var(--line)";

  return (
    <svg
      viewBox="0 0 40 24"
      className="hidden md:block w-8 h-6 shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <path
        d="M 2 12 L 32 12"
        fill="none"
        stroke={strokeColor}
        strokeWidth={state === "active" ? 2.5 : 2}
        strokeOpacity={state === "pending" ? 0.35 : 1}
        strokeDasharray={state === "pending" ? "4 4" : undefined}
        className={state === "active" ? "flow-edge-active" : undefined}
        strokeLinecap="round"
      />
      <polygon
        points="30,7 38,12 30,17"
        fill={strokeColor}
        fillOpacity={state === "pending" ? 0.35 : 1}
      />
    </svg>
  );
}

function VerticalEdge({
  state,
  desktopHidden = true,
}: {
  state: EdgeState;
  desktopHidden?: boolean;
}) {
  const strokeColor =
    state === "active"
      ? "var(--accent)"
      : state === "completed"
      ? "var(--ok-fg)"
      : state === "failed"
      ? "var(--danger-fg)"
      : "var(--line)";

  return (
    <svg
      viewBox="0 0 24 28"
      className={`${desktopHidden ? "md:hidden" : "block"} w-6 h-7 mx-auto shrink-0 overflow-visible`}
      aria-hidden="true"
    >
      <path
        d="M 12 2 L 12 20"
        fill="none"
        stroke={strokeColor}
        strokeWidth={state === "active" ? 2.5 : 2}
        strokeOpacity={state === "pending" ? 0.35 : 1}
        strokeDasharray={state === "pending" ? "4 4" : undefined}
        className={state === "active" ? "flow-edge-active" : undefined}
        strokeLinecap="round"
      />
      <polygon
        points="7,18 12,26 17,18"
        fill={strokeColor}
        fillOpacity={state === "pending" ? 0.35 : 1}
      />
    </svg>
  );
}

function MergeBranchEdge({ state }: { state: EdgeState }) {
  const strokeColor =
    state === "active"
      ? "var(--accent)"
      : state === "completed"
      ? "var(--ok-fg)"
      : state === "failed"
      ? "var(--danger-fg)"
      : "var(--line)";

  return (
    <svg
      viewBox="0 0 64 136"
      className="hidden md:block w-14 h-32 shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <path
        d="M 2 32 C 32 32, 28 68, 56 68"
        fill="none"
        stroke={strokeColor}
        strokeWidth={state === "active" ? 2.5 : 2}
        strokeOpacity={state === "pending" ? 0.35 : 1}
        strokeDasharray={state === "pending" ? "4 4" : undefined}
        className={state === "active" ? "flow-edge-active" : undefined}
        strokeLinecap="round"
      />
      <path
        d="M 2 104 C 32 104, 28 68, 56 68"
        fill="none"
        stroke={strokeColor}
        strokeWidth={state === "active" ? 2.5 : 2}
        strokeOpacity={state === "pending" ? 0.35 : 1}
        strokeDasharray={state === "pending" ? "4 4" : undefined}
        className={state === "active" ? "flow-edge-active" : undefined}
        strokeLinecap="round"
      />
      <polygon
        points="54,63 62,68 54,73"
        fill={strokeColor}
        fillOpacity={state === "pending" ? 0.35 : 1}
      />
    </svg>
  );
}

function NodeCard({
  step,
  state,
  job,
  telemetry,
}: {
  step: PipelineStep;
  state: StepState;
  job: JobRecord | null;
  telemetry?: CopywriterFlowTelemetry;
}) {
  const StepIcon = step.icon;

  const cardTone =
    state === "completed"
      ? "bg-ok-bg text-ok-fg border-line"
      : state === "active"
      ? "bg-warn-bg text-warn-fg border-line ring-2 ring-accent"
      : state === "failed"
      ? "bg-danger-bg text-danger-fg border-line"
      : state === "cancelled"
      ? "bg-warn-bg text-warn-fg border-line opacity-85"
      : "bg-card text-muted border-line/60 opacity-80";

  const statusLabel =
    state === "completed"
      ? "Done"
      : state === "active"
      ? job?.progress_stage === "claimed"
        ? "Claimed"
        : "Active"
      : state === "failed"
      ? "Failed"
      : state === "cancelled"
      ? "Cancelled"
      : "Pending";

  const badges: string[] = [];
  if (step.id === "evidence" && telemetry?.imageCount !== undefined) {
    badges.push(`${telemetry.imageCount} images`);
  }
  if (step.id === "synthesis") {
    if (telemetry?.printedFactsCount !== undefined) {
      badges.push(`${telemetry.printedFactsCount} printed facts`);
    }
    if (telemetry?.conflictsCount !== undefined) {
      badges.push(`${telemetry.conflictsCount} conflicts`);
    }
  }
  if (step.id === "validation") {
    if (telemetry?.titleLength !== undefined) {
      badges.push(`Title ${telemetry.titleLength}/140`);
    }
    if (telemetry?.tagsCount !== undefined) {
      badges.push(`${telemetry.tagsCount}/13 tags`);
    }
  }

  return (
    <div
      className={`relative flex flex-col gap-2 rounded-card border-2 p-3 shadow-hard-sm transition-all min-w-0 ${cardTone}`}
    >
      {/* n8n-style left/right ports on desktop */}
      <span
        className="hidden md:block absolute -left-1.5 top-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full border-2 border-line bg-card"
        aria-hidden="true"
      />
      <span
        className="hidden md:block absolute -right-1.5 top-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full border-2 border-line bg-card"
        aria-hidden="true"
      />

      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control border-chip border-line bg-card text-ink">
            {state === "completed" ? (
              <Check size={14} className="stroke-[3]" />
            ) : state === "active" ? (
              <StepIcon size={14} className="animate-pulse" />
            ) : state === "failed" ? (
              <AlertTriangle size={14} />
            ) : state === "cancelled" ? (
              <Ban size={14} />
            ) : (
              <StepIcon size={14} />
            )}
          </span>
          <span className="font-display text-xs font-bold leading-tight truncate">
            {step.number}. {step.label}
          </span>
        </div>

        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-card px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-ink">
          {state === "active" && (
            <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
          )}
          {statusLabel}
        </span>
      </div>

      <p className="font-mono text-[11px] leading-snug break-words">
        {state === "active" && job?.progress_message
          ? parseProgressMessage(job.progress_message).summary || step.description
          : step.description}
      </p>

      {badges.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {badges.map((badge) => (
            <span
              key={badge}
              className="inline-flex items-center rounded-full border border-line bg-card px-2 py-0.5 font-mono text-[10px] font-bold text-ink"
            >
              {badge}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function CopywriterFlowModal({
  isOpen,
  onClose,
  workspaceId,
  job,
  copywritingMode,
  onJobUpdated,
  onBackToBatch,
  telemetry,
}: CopywriterFlowModalProps) {
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [showGraph, setShowGraph] = useState(false);
  const consoleScrollRef = useRef<HTMLDivElement | null>(null);

  const { summary: progressSummary, logs: progressLogs } = parseProgressMessage(
    job?.progress_message
  );

  useEffect(() => {
    if (!isOpen) return;
    setCancelError(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!consoleOpen || !consoleScrollRef.current) return;
    consoleScrollRef.current.scrollTop = consoleScrollRef.current.scrollHeight;
  }, [progressLogs, consoleOpen]);

  // Refreshes when the parent's job poll hands in a new job while it is queued.
  const workerPresence = useWorkerPresence(
    workspaceId,
    isOpen && copywritingMode === "cli_queue",
    job?.status === "queued" ? job : "idle"
  );

  if (!isOpen) return null;

  const showWorkerNudge = job ? isQueuedWithoutWorker(job, workerPresence) : false;

  const isWaitingForCli =
    copywritingMode === "cli_queue" &&
    (job?.status === "queued" || job?.status === "processing");
  const showCliConsole = progressLogs.length > 0 || isWaitingForCli;

  const canCancel =
    Boolean(job) && (job?.status === "queued" || job?.status === "processing");
  const progressPercent = job
    ? job.status === "completed"
      ? 100
      : Math.max(0, Math.min(100, job.progress_percent ?? 0))
    : 0;

  const handleCancelJob = async () => {
    if (!job || !canCancel || isCancelling) return;
    setIsCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/jobs/${job.id}/cancel`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        setCancelError(data.error || "Failed to cancel job.");
        return;
      }
      if (data.job && onJobUpdated) {
        onJobUpdated(data.job);
      }
    } catch (err: unknown) {
      setCancelError(
        err instanceof Error ? err.message : "Failed to cancel job."
      );
    } finally {
      setIsCancelling(false);
    }
  };

  const inputEdgeState = getEdgeState(job, 0);
  const inputActive = Boolean(job);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="copywriter-flow-modal-title"
    >
      <style>{`
        @keyframes n8n-marching-ants {
          to {
            stroke-dashoffset: -24;
          }
        }
        .flow-edge-active {
          stroke-dasharray: 6 6;
          animation: n8n-marching-ants 0.8s linear infinite;
        }
      `}</style>

      <div
        className="w-full max-w-4xl max-h-[90vh] overflow-y-auto border-2 border-line bg-card rounded-card shadow-hard-lg flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line bg-bg-2 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            {onBackToBatch && (
              <button
                type="button"
                onClick={onBackToBatch}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border-2 border-line bg-card text-ink font-display text-xs font-bold shadow-hard-xs hover:bg-bg whitespace-nowrap cursor-pointer"
              >
                <ArrowLeft size={13} />
                <span>Back to Batch</span>
              </button>
            )}
            <h2
              id="copywriter-flow-modal-title"
              className="font-display text-base font-extrabold text-ink"
            >
              AI Copywriting Pipeline
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border-chip border-line font-mono text-[11px] font-bold whitespace-nowrap ${
                copywritingMode === "cli_queue"
                  ? "bg-ok-bg text-ok-fg"
                  : "bg-info-bg text-info-fg"
              }`}
            >
              {copywritingMode === "cli_queue" ? (
                <>
                  <Terminal size={11} /> CLI Queue
                </>
              ) : (
                <>
                  <Sparkles size={11} /> Direct API
                </>
              )}
            </span>
            <WorkerPresenceBadge presence={workerPresence} />
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI flow modal"
            className="inline-flex items-center justify-center h-8 w-8 rounded-control border-2 border-line bg-card text-ink hover:bg-bg-2 shadow-hard-xs cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          {showWorkerNudge && <WorkerNudge />}

          {/* Progress Summary */}
          <div className="rounded-control border-2 border-line bg-bg-2 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold uppercase tracking-wider text-muted">
                  Status:
                </span>
                {job ? (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border-chip border-line font-mono text-[11px] font-bold uppercase ${
                      job.status === "completed"
                        ? "bg-ok-bg text-ok-fg"
                        : job.status === "failed"
                        ? "bg-danger-bg text-danger-fg"
                        : job.status === "cancelled"
                        ? "bg-warn-bg text-warn-fg"
                        : "bg-warn-bg text-warn-fg"
                    }`}
                  >
                    {(job.status === "queued" || job.status === "processing") && (
                      <RotateCcw size={11} className="animate-spin" />
                    )}
                    {job.status}
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border-chip border-line bg-card font-mono text-[11px] font-bold text-muted">
                    Idle
                  </span>
                )}
              </div>
              <span className="font-mono text-xs font-bold text-ink">
                {progressPercent}%
              </span>
            </div>

            <div className="h-2.5 w-full rounded-full border-chip border-line bg-card overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  job?.status === "failed"
                    ? "bg-danger-fg"
                    : job?.status === "cancelled"
                    ? "bg-muted"
                    : job?.status === "completed"
                    ? "bg-ok-fg"
                    : "bg-accent"
                }`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            <p className="font-mono text-xs text-ink">
              {progressSummary ||
                "No active copywriting run. Trigger Regenerate or a field tweak to start."}
            </p>
          </div>

          {/* Collapsible Live CLI Console */}
          {showCliConsole && (
            <div className="rounded-control border-2 border-line bg-terminal-bg text-terminal-fg overflow-hidden shadow-hard-xs">
              <button
                type="button"
                onClick={() => setConsoleOpen((prev) => !prev)}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 border-b border-terminal-fg/10 bg-terminal-bg hover:bg-terminal-fg/5 font-mono text-xs font-bold cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-terminal-live">
                  {consoleOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span>&gt;_ Live CLI</span>
                  {job?.status === "processing" && (
                    <span className="h-2 w-2 rounded-full bg-terminal-live animate-pulse" />
                  )}
                </span>
                <span className="text-[11px] font-normal text-terminal-fg/60">
                  {progressLogs.length > 0
                    ? `${progressLogs.length} ${progressLogs.length === 1 ? "line" : "lines"}`
                    : "waiting"}
                </span>
              </button>

              {consoleOpen && (
                <div
                  ref={consoleScrollRef}
                  className="max-h-44 overflow-y-auto px-3.5 py-2.5 font-mono text-[11px] leading-relaxed space-y-1"
                >
                  {progressLogs.length > 0 ? (
                    progressLogs.map((line, idx) => (
                      <div
                        key={`${idx}-${line}`}
                        className={
                          line.includes("Error:") || line.includes("failed:")
                            ? "text-terminal-err break-words"
                            : line.includes("Tool ->")
                            ? "text-terminal-ok break-words"
                            : "text-terminal-fg break-words"
                        }
                      >
                        {line}
                      </div>
                    ))
                  ) : (
                    <div className="text-terminal-ok/80 animate-pulse">
                      {job?.status === "queued"
                        ? "Queued for local CLI worker (waiting for worker to claim)..."
                        : "Waiting for CLI stream output..."}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 6-Step Progress Checklist (Default) / Architecture Graph Toggle */}
          <div className="rounded-card border-2 border-line bg-bg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
                {showGraph
                  ? "n8n-Style Node Graph · 2 Inputs → 6 Stages"
                  : "Pipeline Progress · 6 Stages"}
              </span>
              <button
                type="button"
                aria-expanded={showGraph}
                onClick={() => setShowGraph((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-control border-chip border-line font-mono text-[11px] font-bold shadow-hard-xs transition-colors cursor-pointer ${
                  showGraph
                    ? "bg-ink text-bg"
                    : "bg-card text-ink hover:bg-bg-2"
                }`}
              >
                <GitBranch size={12} />
                <span>Architecture / Graph</span>
              </button>
            </div>

            {!showGraph ? (
              <ol className="space-y-2">
                {PIPELINE_STEPS.map((step, idx) => {
                  const state = getStepState(job, idx);
                  const StepIcon = step.icon;
                  const toneClass =
                    state === "completed"
                      ? "bg-ok-bg text-ok-fg border-line"
                      : state === "active"
                      ? "bg-warn-bg text-warn-fg border-line ring-2 ring-accent"
                      : state === "failed"
                      ? "bg-danger-bg text-danger-fg border-line"
                      : state === "cancelled"
                      ? "bg-warn-bg text-warn-fg border-line opacity-85"
                      : "bg-card text-muted border-line/60";
                  const statusLabel =
                    state === "completed"
                      ? "Done"
                      : state === "active"
                      ? job?.progress_stage === "claimed"
                        ? "Claimed"
                        : "Running"
                      : state === "failed"
                      ? "Failed"
                      : state === "cancelled"
                      ? "Cancelled"
                      : "Pending";

                  return (
                    <li
                      key={step.id}
                      className={`flex items-start gap-3 rounded-control border-2 p-3 transition-all ${toneClass}`}
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control border-chip border-line bg-card text-ink">
                        {state === "completed" ? (
                          <Check size={14} className="stroke-[3]" />
                        ) : state === "active" ? (
                          <StepIcon size={14} className="animate-pulse" />
                        ) : state === "failed" ? (
                          <AlertTriangle size={14} />
                        ) : state === "cancelled" ? (
                          <Ban size={14} />
                        ) : (
                          <StepIcon size={14} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-display text-xs font-bold">
                            {step.number}. {step.label}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-card px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-ink">
                            {state === "active" && (
                              <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
                            )}
                            {statusLabel}
                          </span>
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] leading-snug break-words">
                          {state === "active" && job?.progress_message
                            ? parseProgressMessage(job.progress_message).summary ||
                              step.description
                            : step.description}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <>
                {/* Tier 1: Dual Input Branches -> Stage 1 (Queued / Claimed) */}
            <div className="flex flex-col md:flex-row md:items-center gap-2 md:gap-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 gap-2.5 md:w-[44%] shrink-0">
                {/* Input Branch 1: Supplier Photos */}
                <div
                  className={`relative flex flex-col gap-1.5 rounded-card border-2 p-3 shadow-hard-sm ${
                    inputActive
                      ? "border-line bg-info-bg text-info-fg"
                      : "border-line bg-card text-ink"
                  }`}
                >
                  <span
                    className="hidden md:block absolute -right-1.5 top-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full border-2 border-line bg-card"
                    aria-hidden="true"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-control border-chip border-line bg-card text-ink">
                        <ImageIcon size={13} />
                      </span>
                      <span className="font-display text-xs font-bold truncate">
                        Supplier Photos
                      </span>
                    </div>
                    <span className="rounded-full border border-line bg-card px-2 py-0.5 font-mono text-[10px] font-bold text-ink">
                      M/V/D
                    </span>
                  </div>
                  <p className="font-mono text-[11px] leading-snug">
                    Main, variation &amp; description image assets
                    {telemetry?.imageCount !== undefined
                      ? ` · ${telemetry.imageCount} inspected`
                      : ""}
                  </p>
                </div>

                {/* Input Branch 2: Specs & Shop Rules */}
                <div
                  className={`relative flex flex-col gap-1.5 rounded-card border-2 p-3 shadow-hard-sm ${
                    inputActive
                      ? "border-line bg-info-bg text-info-fg"
                      : "border-line bg-card text-ink"
                  }`}
                >
                  <span
                    className="hidden md:block absolute -right-1.5 top-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full border-2 border-line bg-card"
                    aria-hidden="true"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-control border-chip border-line bg-card text-ink">
                        <BookOpen size={13} />
                      </span>
                      <span className="font-display text-xs font-bold truncate">
                        Specs &amp; Shop Rules
                      </span>
                    </div>
                    <span className="rounded-full border border-line bg-card px-2 py-0.5 font-mono text-[10px] font-bold text-ink">
                      Policy
                    </span>
                  </div>
                  <p className="font-mono text-[11px] leading-snug">
                    voice · seo_rules · banned_language
                  </p>
                </div>
              </div>

              {/* Merge Connector */}
              <MergeBranchEdge state={inputEdgeState} />
              <VerticalEdge state={inputEdgeState} />

              {/* Stage 1: Queued / Claimed */}
              <div className="flex-1 min-w-0">
                <NodeCard
                  step={PIPELINE_STEPS[0]}
                  state={getStepState(job, 0)}
                  job={job}
                  telemetry={telemetry}
                />
              </div>
            </div>

            {/* Connector: Stage 1 -> Stage 2 */}
            <VerticalEdge state={getEdgeState(job, 1)} desktopHidden={false} />

            {/* Tier 2: Stages 2 -> 3 -> 4 */}
            <div className="flex flex-col md:flex-row md:items-stretch gap-2 md:gap-0">
              <div className="flex-1 min-w-0">
                <NodeCard
                  step={PIPELINE_STEPS[1]}
                  state={getStepState(job, 1)}
                  job={job}
                  telemetry={telemetry}
                />
              </div>
              <div className="flex items-center justify-center">
                <HorizontalEdge state={getEdgeState(job, 2)} />
                <VerticalEdge state={getEdgeState(job, 2)} />
              </div>
              <div className="flex-1 min-w-0">
                <NodeCard
                  step={PIPELINE_STEPS[2]}
                  state={getStepState(job, 2)}
                  job={job}
                  telemetry={telemetry}
                />
              </div>
              <div className="flex items-center justify-center">
                <HorizontalEdge state={getEdgeState(job, 3)} />
                <VerticalEdge state={getEdgeState(job, 3)} />
              </div>
              <div className="flex-1 min-w-0">
                <NodeCard
                  step={PIPELINE_STEPS[3]}
                  state={getStepState(job, 3)}
                  job={job}
                  telemetry={telemetry}
                />
              </div>
            </div>

            {/* Connector: Stage 4 -> Stage 5 */}
            <VerticalEdge state={getEdgeState(job, 4)} desktopHidden={false} />

            {/* Tier 3: Stages 5 -> 6 */}
            <div className="flex flex-col md:flex-row md:items-stretch gap-2 md:gap-0">
              <div className="flex-1 min-w-0">
                <NodeCard
                  step={PIPELINE_STEPS[4]}
                  state={getStepState(job, 4)}
                  job={job}
                  telemetry={telemetry}
                />
              </div>
              <div className="flex items-center justify-center">
                <HorizontalEdge state={getEdgeState(job, 5)} />
                <VerticalEdge state={getEdgeState(job, 5)} />
              </div>
              <div className="flex-1 min-w-0">
                <NodeCard
                  step={PIPELINE_STEPS[5]}
                  state={getStepState(job, 5)}
                  job={job}
                  telemetry={telemetry}
                />
              </div>
            </div>
              </>
            )}
          </div>

          {/* Job Timestamps & Error Details */}
          {job && (
            <div className="rounded-control border-2 border-line bg-bg-2 p-3.5 space-y-2 font-mono text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <span className="text-muted font-bold">Started: </span>
                  <span className="text-ink">{formatTimestamp(job.started_at)}</span>
                </div>
                <div>
                  <span className="text-muted font-bold">Finished: </span>
                  <span className="text-ink">{formatTimestamp(job.finished_at)}</span>
                </div>
              </div>
              {job.error && (
                <div className="rounded-control border-chip border-line bg-danger-bg text-danger-fg p-2.5 font-semibold break-words">
                  Error: {job.error}
                </div>
              )}
            </div>
          )}

          {cancelError && (
            <div className="rounded-control border-2 border-line bg-danger-bg text-danger-fg p-3 font-mono text-xs font-bold">
              {cancelError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-line bg-bg-2 px-5 py-3.5">
          <Link
            href="/shop-profiles"
            className="font-mono text-xs font-bold text-ink underline underline-offset-4 hover:opacity-80 whitespace-nowrap"
          >
            Configure AI &amp; SEO rules →
          </Link>

          <div className="flex items-center gap-2.5 ml-auto">
            {canCancel && (
              <button
                type="button"
                onClick={handleCancelJob}
                disabled={isCancelling}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-control border-2 border-line bg-danger-bg text-danger-fg font-display text-xs font-bold shadow-hard-xs hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Ban size={13} />
                {isCancelling ? "Cancelling..." : "Cancel job"}
              </button>
            )}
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
    </div>
  );
}
