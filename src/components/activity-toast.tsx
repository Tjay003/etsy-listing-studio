"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Loader2, Sparkles, X } from "lucide-react";

export interface CatalogToastState {
  id: number;
  tone: "ok" | "info" | "error" | "progress";
  title: string;
  detail?: string;
  progressPercent?: number;
  actionLabel?: string;
  onAction?: () => void;
  autoDismissMs?: number;
}

export function CatalogActivityToast({
  toast,
  onDismiss,
}: {
  toast: CatalogToastState | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  const isError = toast.tone === "error";
  const isProgress = toast.tone === "progress";
  const pct =
    typeof toast.progressPercent === "number"
      ? Math.max(0, Math.min(100, Math.round(toast.progressPercent)))
      : 0;

  const badgeClass =
    toast.tone === "ok"
      ? "bg-ok-bg text-ok-fg"
      : toast.tone === "error"
      ? "bg-danger-bg text-danger-fg"
      : toast.tone === "progress"
      ? "bg-accent text-accent-on"
      : "bg-info-bg text-info-fg";

  return (
    <div className="fixed bottom-24 right-4 z-40 w-[calc(100vw-2rem)] max-w-sm sm:right-6 lg:bottom-6 pointer-events-none">
      <div
        data-testid="catalog-activity-toast"
        role={isProgress ? undefined : isError ? "alert" : "status"}
        aria-live={isProgress ? "off" : isError ? "assertive" : "polite"}
        className="pointer-events-auto rounded-card border-2 border-line bg-card p-3.5 text-ink shadow-hard-lg space-y-2.5"
      >
        <div className="flex items-start gap-2.5">
          <span
            aria-hidden="true"
            className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line ${badgeClass}`}
          >
            {toast.tone === "ok" ? (
              <Check size={14} />
            ) : toast.tone === "error" ? (
              <AlertTriangle size={14} />
            ) : toast.tone === "progress" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Sparkles size={14} />
            )}
          </span>

          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-display text-sm font-bold text-ink leading-snug">
              {toast.title}
            </p>
            {toast.detail && (
              <p className="text-xs text-muted leading-snug break-words">
                {toast.detail}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-transparent text-muted hover:border-line hover:bg-bg-2 hover:text-ink cursor-pointer"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        {isProgress && (
          <div
            role="progressbar"
            aria-label="One-shot build progress"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full border border-line bg-bg-2"
          >
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        )}

        {toast.actionLabel && toast.onAction && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={toast.onAction}
              className="btn-secondary min-h-[30px] px-2.5 py-1 text-xs"
            >
              {toast.actionLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Toast state with tone-based auto-dismiss (errors stay 7s, progress until replaced). */
export function useActivityToast() {
  const [toast, setToast] = useState<CatalogToastState | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((next: Omit<CatalogToastState, "id">) => {
    const id = ++toastIdRef.current;
    const defaultAutoDismissMs =
      next.tone === "progress" ? 0 : next.tone === "error" ? 7000 : 4500;
    setToast({
      ...next,
      id,
      autoDismissMs: next.autoDismissMs ?? defaultAutoDismissMs,
    });
  }, []);

  useEffect(() => {
    if (!toast || !toast.autoDismissMs) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, toast.autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const dismissToast = useCallback(() => setToast(null), []);

  return { toast, showToast, dismissToast };
}
