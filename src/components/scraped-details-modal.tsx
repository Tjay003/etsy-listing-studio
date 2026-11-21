"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  X,
  ExternalLink,
  FileText,
  Loader2,
  AlertTriangle,
  ArrowUpRight,
  Image as ImageIcon,
  Layers,
  Star,
} from "lucide-react";
import type {
  ProductImageRecord,
  ProductWithDetails,
} from "@/services/ingest-service";
import { formatItemNumber } from "@/lib/domain/item-numbering";

export interface ScrapedDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  productId: string;
  initialTitle?: string;
}

type ProductImageWithUrl = ProductImageRecord & { url?: string };

function resolveImageUrl(img: ProductImageWithUrl): string {
  if (img.remote_url) return img.remote_url;
  if (img.r2_key) return `/api/storage/${img.r2_key.replace(/^\/+/, "")}`;
  if (img.url) return img.url;
  return "/placeholder.svg";
}

function formatSpecValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function ScrapedDetailsModal({
  isOpen,
  onClose,
  workspaceId,
  productId,
  initialTitle,
}: ScrapedDetailsModalProps) {
  const [product, setProduct] = useState<ProductWithDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/workspaces/${workspaceId}/products/${productId}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            data?.error || `Failed to load product details (${res.status})`
          );
        }
        return (data.product ?? data) as ProductWithDetails;
      })
      .then((loaded) => {
        setProduct(loaded);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load scraped product details"
        );
        setLoading(false);
      });

    return () => controller.abort();
  }, [isOpen, workspaceId, productId, reloadKey]);

  if (!isOpen) return null;

  const images: ProductImageWithUrl[] = (product?.images ||
    []) as ProductImageWithUrl[];
  const mainImages = images.filter((img) => img.role === "main");
  const variationImages = images.filter((img) => img.role === "variation");
  const descriptionImages = images.filter((img) => img.role === "description");

  const mainCount = product?.imageCounts?.main ?? mainImages.length;
  const varCount = product?.imageCounts?.variation ?? variationImages.length;
  const descCount = product?.imageCounts?.description ?? descriptionImages.length;
  const totalCount = mainCount + varCount + descCount;

  const itemNumberLabel = product
    ? product.itemNumberFormatted || formatItemNumber(product.item_number)
    : null;

  const specEntries =
    product?.specs &&
    typeof product.specs === "object" &&
    !Array.isArray(product.specs)
      ? Object.entries(product.specs).filter(([, val]) => {
          const formatted = formatSpecValue(val).trim();
          return formatted.length > 0;
        })
      : [];

  const hasDescriptionText = Boolean(
    product?.description_text && product.description_text.trim().length > 0
  );
  const hasNotes = Boolean(product?.notes && product.notes.trim().length > 0);

  const roleGroups: Array<{
    key: "main" | "variation" | "description";
    label: string;
    items: ProductImageWithUrl[];
  }> = [
    { key: "main", label: "Main", items: mainImages },
    { key: "variation", label: "Variation", items: variationImages },
    { key: "description", label: "Description", items: descriptionImages },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scraped details inspector"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[92vh] w-[900px] max-w-full flex-col overflow-hidden rounded-card border-2 border-line bg-card text-ink shadow-hard-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-line bg-card px-5 py-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control border-2 border-line bg-bg-2 text-ink">
              <FileText size={18} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                {itemNumberLabel && (
                  <span className="inline-flex items-center rounded-control border-2 border-line bg-accent-soft px-2 py-0.5 font-mono text-xs font-bold text-ink">
                    {itemNumberLabel}
                  </span>
                )}
                <h2 className="m-0 truncate font-display text-lg font-bold leading-snug text-ink sm:text-xl">
                  {product?.title || initialTitle || "Scraped product details"}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted">
                {product?.supplier_price && (
                  <span className="inline-flex items-center rounded-full border-chip border-line bg-bg-2 px-2 py-0.5 font-semibold text-ink">
                    Supplier: {product.supplier_price}
                  </span>
                )}
                {product?.source_url ? (
                  <a
                    href={product.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex max-w-full items-center gap-1 truncate text-accent-text underline-offset-2 hover:underline"
                  >
                    <ExternalLink size={12} className="shrink-0" />
                    <span className="truncate">{product.source_url}</span>
                  </a>
                ) : (
                  product && <span>No source URL recorded</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href={`/studio/${productId}`}
              onClick={onClose}
              className="inline-flex h-9 items-center gap-1.5 rounded-control border-2 border-line bg-accent px-3 font-display text-xs font-bold text-accent-on shadow-hard-xs transition-transform hover:brightness-105 active:translate-x-[1px] active:translate-y-[1px]"
            >
              Open in Studio
              <ArrowUpRight size={14} />
            </Link>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-control border-2 border-line bg-card text-ink transition-transform hover:bg-bg-2 active:translate-x-[1px] active:translate-y-[1px]"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading && (
            <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-muted">
              <Loader2 size={24} className="animate-spin text-ink" />
              <span className="font-mono text-xs">
                Loading scraped product details...
              </span>
            </div>
          )}

          {!loading && error && (
            <div className="flex flex-col items-start gap-3 rounded-control border-2 border-line bg-danger-bg p-4 text-danger-fg">
              <div className="flex items-center gap-2 font-display text-sm font-bold">
                <AlertTriangle size={16} />
                <span>Could not load scraped details</span>
              </div>
              <p className="m-0 font-mono text-xs">{error}</p>
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                className="inline-flex h-9 cursor-pointer items-center rounded-control border-2 border-line bg-card px-3 font-display text-xs font-bold text-ink shadow-hard-xs hover:bg-bg-2"
              >
                Retry
              </button>
            </div>
          )}

          {!loading && !error && product && (
            <div className="flex flex-col gap-5">
              {/* Pipeline details (collapsed AI Input Summary) */}
              <details className="rounded-control border-2 border-line bg-bg-2">
                <summary className="flex cursor-pointer select-none items-center justify-between gap-2 px-3.5 py-2.5 font-display text-xs font-bold uppercase tracking-wider text-ink">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers size={14} />
                    Pipeline details
                  </span>
                  <span className="font-mono text-[11px] font-medium normal-case tracking-normal text-muted">
                    {totalCount} images
                  </span>
                </summary>
                <div className="flex flex-col gap-2.5 border-t border-hair p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-display text-xs font-bold uppercase tracking-wider text-ink">
                      AI Input Summary
                    </span>
                    <span className="font-mono text-[11px] font-medium text-muted">
                      Up to 48 images fed to Sharp Contact Sheet
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-full border-chip border-line bg-card px-2.5 py-1 font-mono text-xs font-bold text-ink">
                      Main: {mainCount}
                    </span>
                    <span className="inline-flex items-center rounded-full border-chip border-line bg-card px-2.5 py-1 font-mono text-xs font-bold text-ink">
                      Variations: {varCount}
                    </span>
                    <span className="inline-flex items-center rounded-full border-chip border-line bg-card px-2.5 py-1 font-mono text-xs font-bold text-ink">
                      Description: {descCount}
                    </span>
                    <span className="inline-flex items-center rounded-full border-chip border-line bg-info-bg px-2.5 py-1 font-mono text-xs font-bold text-info-fg">
                      Total: {totalCount}
                    </span>
                  </div>
                </div>
              </details>

              {/* Scraped Description Text */}
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h3 className="m-0 font-display text-xs font-bold uppercase tracking-wider text-ink">
                    Scraped Description Text
                  </h3>
                  {hasDescriptionText && (
                    <span className="font-mono text-[11px] text-muted">
                      {product.description_text.length.toLocaleString()} chars
                    </span>
                  )}
                </div>

                {hasDescriptionText ? (
                  <pre className="m-0 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-control border-2 border-line bg-bg-2 p-3.5 font-mono text-xs leading-relaxed text-ink">
                    {product.description_text}
                  </pre>
                ) : (
                  <div className="rounded-control border-[1.5px] border-dashed border-line bg-bg-2 p-3.5 font-mono text-xs text-muted">
                    No description text scraped — AI will rely on the Vision
                    Contact Sheet &amp; specs.
                  </div>
                )}
              </section>

              {/* Supplier Specs & Notes */}
              {(specEntries.length > 0 || hasNotes) && (
                <section className="flex flex-col gap-2.5">
                  <h3 className="m-0 font-display text-xs font-bold uppercase tracking-wider text-ink">
                    Supplier Specs
                  </h3>

                  {specEntries.length > 0 && (
                    <div className="overflow-hidden rounded-control border-2 border-line">
                      <table className="w-full border-collapse text-left">
                        <thead>
                          <tr className="border-b-2 border-line bg-bg-2 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                            <th className="w-2/5 px-3.5 py-2">Spec</th>
                            <th className="px-3.5 py-2">Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-hair text-xs">
                          {specEntries.map(([key, value]) => (
                            <tr key={key} className="bg-card">
                              <td className="px-3.5 py-2 align-top font-mono font-semibold text-muted">
                                {key}
                              </td>
                              <td className="break-words px-3.5 py-2 align-top text-ink">
                                {formatSpecValue(value)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {hasNotes && (
                    <div className="rounded-control border-2 border-line bg-warn-bg/40 p-3">
                      <div className="mb-1 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                        Notes
                      </div>
                      <div className="whitespace-pre-wrap break-words text-xs leading-relaxed text-ink">
                        {product.notes}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Image Breakdown by Role */}
              <section className="flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <h3 className="m-0 inline-flex items-center gap-1.5 font-display text-xs font-bold uppercase tracking-wider text-ink">
                    <ImageIcon size={14} />
                    Image Breakdown by Role
                  </h3>
                  <span className="font-mono text-[11px] text-muted">
                    {images.length} stored
                  </span>
                </div>

                {images.length === 0 ? (
                  <div className="rounded-control border-[1.5px] border-dashed border-line bg-bg-2 p-4 font-mono text-xs text-muted">
                    No scraped images stored for this product.
                  </div>
                ) : (
                  <div className="flex flex-col gap-4">
                    {roleGroups.map((group) => (
                      <div key={group.key} className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-display text-xs font-bold text-ink">
                            {group.label}
                          </span>
                          <span className="inline-flex items-center rounded-full border border-line bg-bg-2 px-2 py-0.5 font-mono text-[11px] font-semibold text-muted">
                            {group.items.length}
                          </span>
                        </div>

                        {group.items.length === 0 ? (
                          <p className="m-0 font-mono text-xs text-muted">
                            No {group.label.toLowerCase()} images.
                          </p>
                        ) : (
                          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5">
                            {group.items.map((img, idx) => {
                              const isRef =
                                product.reference_image_id === img.id;
                              return (
                                <div
                                  key={img.id}
                                  className={`flex flex-col overflow-hidden rounded-control border-2 bg-bg ${
                                    isRef
                                      ? "border-accent shadow-hard-accent"
                                      : "border-line shadow-hard-xs"
                                  }`}
                                >
                                  <div className="relative aspect-square bg-bg-2">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={resolveImageUrl(img)}
                                      alt={
                                        img.variation_name ||
                                        `${group.label} #${idx + 1}`
                                      }
                                      className="h-full w-full object-cover"
                                    />
                                    <span className="absolute left-1.5 top-1.5 rounded border border-line bg-card px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
                                      #{idx + 1}
                                    </span>
                                    {isRef && (
                                      <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded border border-line bg-accent px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent-on">
                                        <Star
                                          size={9}
                                          className="fill-current"
                                        />
                                        REF
                                      </span>
                                    )}
                                  </div>
                                  {(img.variation_name || isRef) && (
                                    <div className="flex items-center justify-between gap-1 border-t-2 border-line bg-card px-2 py-1.5">
                                      <span className="truncate font-display text-[11px] font-semibold text-ink">
                                        {img.variation_name || "Reference image"}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
