"use client";

import { useState, useTransition } from "react";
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
} from "lucide-react";
import type { ProductWithDetails } from "@/services/ingest-service";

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
}: {
  workspaceId: string;
  shopProfileId: string;
  nextItemNumber: number;
  products: ProductWithDetails[];
  pipelineCounts: Record<string, number>;
  currentStatus: string;
  initialSearch: string;
  billingEnabled?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState(initialSearch);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceInput, setPriceInput] = useState("");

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

  const productsNeedingCopy = initialProducts.filter((p) => p.status === "draft");

  async function handleBatchGenerate() {
    const targetProductIds =
      selectedIds.length > 0
        ? selectedIds
        : productsNeedingCopy.map((p) => p.id);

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

  const selectedCount = selectedIds.length;
  const estimatedCredits = selectedCount * 17; // 1 copy (1) + 4 scenes (16)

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
            className="btn-secondary flex items-center gap-2"
          >
            <LinkIcon size={16} />
            <span>Paste AliExpress URLs</span>
          </Link>

          <Link
            href="/harvest#dropzone"
            className="btn-secondary flex items-center gap-2"
          >
            <Upload size={16} />
            <span>Upload raw photos</span>
          </Link>

          <button
            onClick={handleBatchGenerate}
            disabled={isBatchGenerating || (selectedCount === 0 && productsNeedingCopy.length === 0)}
            className="btn-primary flex items-center gap-2 disabled:opacity-50"
            title="Batch generate copywriting jobs for selected products or products in draft"
          >
            {isBatchGenerating ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Zap size={16} />
            )}
            <span>⚡ Batch Generate Copy & Scenes</span>
            <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-xs font-semibold text-bg">
              {selectedCount > 0
                ? billingEnabled
                  ? `${selectedCount} selected · ${estimatedCredits} cr`
                  : `${selectedCount} selected`
                : `${productsNeedingCopy.length} needing copy`}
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
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full border border-line bg-ok" />
            <h2 className="font-display text-lg font-bold">Bulk Harvest Queue</h2>
            <Link
              href="/harvest"
              className="ml-auto font-mono text-xs font-semibold text-accent hover:underline"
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
          <div className="mt-auto flex gap-2">
            <Link
              href="/harvest"
              className="btn-secondary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs"
            >
              <Pause size={14} />
              <span>Queue settings</span>
            </Link>
            <Link
              href="/harvest"
              className="flex flex-1 items-center justify-center rounded-control border-2 border-line bg-ink py-2 text-xs font-bold text-bg shadow-hard-sm"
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
          className="flex flex-1 items-center gap-2 sm:max-w-md"
        >
          <div className="relative flex-1">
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
          <button type="submit" className="btn-secondary min-h-[44px]">
            Search
          </button>
        </form>

        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">
            Showing {initialProducts.length} items
          </span>
        </div>
      </div>

      {/* Product Catalog Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-line bg-bg-2 text-xs font-semibold text-muted">
                <th className="w-10 p-3 text-center">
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
                <th className="w-16 p-3 font-mono">#ITEM</th>
                <th className="p-3">PRODUCT / SOURCE</th>
                <th className="w-28 p-3 font-mono">IMAGES</th>
                <th className="w-24 p-3">COPY</th>
                <th className="w-24 p-3">SCENES</th>
                <th className="w-32 p-3">QUOTATION</th>
                <th className="w-24 p-3 text-right">ACTIONS</th>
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
                      <td className="p-3 text-center">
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
                      <td className="p-3 font-mono font-bold text-ink">
                        {p.itemNumberFormatted}
                      </td>

                      {/* Title + Thumbnail + Source */}
                      <td className="p-3">
                        <div className="flex items-center gap-3">
                          {p.thumbnailUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={p.thumbnailUrl}
                              alt=""
                              className="h-12 w-12 rounded-lg border border-line object-cover"
                            />
                          ) : (
                            <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-line bg-bg-2 font-mono text-xs">
                              IMG
                            </div>
                          )}
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <span className="truncate font-semibold text-ink max-w-sm">
                              {p.title || "Untitled Product"}
                            </span>
                            <div className="flex items-center gap-2 text-xs text-muted">
                              {p.source_domain === "manual" ? (
                                <span className="rounded bg-bg-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">
                                  raw upload · R2
                                </span>
                              ) : (
                                <span className="rounded bg-ok-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ok-fg">
                                  aliexpress.com · CDN linked
                                </span>
                              )}
                              {p.source_url && (
                                <a
                                  href={p.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-0.5 hover:underline"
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
                      <td className="p-3 font-mono text-xs">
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
                      <td className="p-3">
                        <span className="chip border bg-bg-2">
                          {p.status === "draft" ? "Draft" : p.status}
                        </span>
                      </td>

                      {/* Scene Status */}
                      <td className="p-3">
                        <span className="chip border bg-bg-2">
                          {p.edited_photos_ready ? "Ready" : "0 / 4"}
                        </span>
                      </td>

                      {/* Quotation Price */}
                      <td className="p-3">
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
                            className="font-mono text-xs font-semibold text-accent-text hover:underline"
                          >
                            {p.quotation_price || "+ Add Price"}
                          </button>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/studio/${p.id}`}
                            className="btn-secondary min-h-[30px] px-2 py-1 text-xs"
                            title="Open in Studio"
                          >
                            Studio
                          </Link>

                          <button
                            onClick={() => handleToggleTrash(p)}
                            className="btn-secondary min-h-[30px] p-1.5 text-muted hover:text-danger-fg"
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
    </div>
  );
}
