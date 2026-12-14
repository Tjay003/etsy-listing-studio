import Link from "next/link";
import { AlertCircle, Trash2 } from "lucide-react";
import { TRASH_URL } from "@/lib/single-file-upload";

export interface StorageFullNoticeProps {
  /** The server's message, shown exactly as sent. */
  message: string;
  /** Where to free space; defaults to the Catalog Trash tab. */
  trashUrl?: string | null;
  className?: string;
}

/** Inline "Storage full" alert with a Go to Trash link (HTTP 507 STORAGE_FULL). */
export function StorageFullNotice({ message, trashUrl, className }: StorageFullNoticeProps) {
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center gap-2 rounded-lg border-2 border-line bg-danger-bg p-3 text-sm font-semibold text-danger-fg${
        className ? ` ${className}` : ""
      }`}
    >
      <AlertCircle size={18} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
      <Link
        href={trashUrl || TRASH_URL}
        className="btn-secondary inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap px-3 text-xs focus-ring"
      >
        <Trash2 size={13} aria-hidden="true" />
        Go to Trash
      </Link>
    </div>
  );
}
