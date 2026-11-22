"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { formatItemNumber } from "@/lib/domain/item-numbering";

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
  products,
  activeProductId,
  onNavigate,
  onClose,
}: {
  products: StudioRailProduct[];
  activeProductId: string;
  onNavigate?: () => void;
  onClose?: () => void;
}) {
  const [filter, setFilter] = useState<RailFilter>("all");
  const [pendingId, setPendingId] = useState<string | null>(null);

  useEffect(() => {
    setPendingId(null);
  }, [activeProductId]);

  const effectiveActiveId = pendingId ?? activeProductId;

  const filteredProducts = useMemo(
    () => products.filter((item) => matchesFilter(item, filter)),
    [products, filter]
  );

  return (
    <div className="flex h-full flex-col bg-card">
      <div className="flex items-center justify-between border-b-2 border-line px-3 py-2.5">
        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
          Listings ({filteredProducts.length}/{products.length})
        </span>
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

      {/* Filter pills */}
      <div
        role="group"
        aria-label="Filter studio listings"
        className="flex flex-wrap gap-1 border-b border-hair px-3 py-2 bg-bg-2/50"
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
                {/* 36x36 thumbnail */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.thumbnailUrl}
                  alt=""
                  width={36}
                  height={36}
                  className="h-9 w-9 shrink-0 rounded-sm border border-line bg-bg-2 object-cover"
                />
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-[11px] font-bold text-ink shrink-0">
                      #{formatItemNumber(item.item_number)}
                    </span>
                    <CopyStatusChip item={item} />
                  </div>
                  <span className="truncate text-xs font-semibold text-ink">
                    {item.title}
                  </span>
                </div>
              </Link>
            );
          })
        )}
      </nav>
    </div>
  );
}
