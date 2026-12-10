"use client";

import { useEffect, useId, useRef } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
  pending?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Centralized native `<dialog>` confirmation modal.
 * Relies on `showModal()` for top-layer focus containment, inert background,
 * and native Escape-key dismissal without duplicating focus-trap logic.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "default",
  pending = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal();
    } else if (!open && dialog.open && typeof dialog.close === "function") {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) onCancel();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !pending) {
          onCancel();
        }
      }}
      className="w-full max-w-md rounded-card border-2 border-line bg-card p-0 text-ink shadow-hard-lg"
    >
      <div className="space-y-4 p-5">
        <div className="flex items-start gap-3">
          {tone === "danger" && (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border-2 border-line bg-danger-bg text-danger-fg shadow-hard-xs">
              <AlertTriangle size={16} aria-hidden="true" />
            </span>
          )}
          <div className="min-w-0 space-y-1.5">
            <h2
              id={titleId}
              className="font-display text-base font-extrabold leading-tight text-ink"
            >
              {title}
            </h2>
            <p
              id={descriptionId}
              className="text-sm leading-relaxed text-muted"
            >
              {description}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            autoFocus={tone === "danger"}
            disabled={pending}
            onClick={onCancel}
            className="btn-secondary min-h-[38px] px-4 text-xs"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus={tone !== "danger"}
            disabled={pending}
            onClick={() => void onConfirm()}
            className={
              tone === "danger"
                ? "btn min-h-[38px] border-danger-fg bg-danger-bg px-4 text-xs text-danger-fg"
                : "btn-primary min-h-[38px] px-4 text-xs"
            }
          >
            {pending && (
              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            )}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
