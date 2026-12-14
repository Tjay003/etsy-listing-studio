"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ExternalLink,
  ImagePlus,
  Loader2,
  Search,
  Upload,
  X,
  AlertTriangle,
} from "lucide-react";
import type { ProductWithDetails } from "@/services/ingest-service";
import type { ProductSceneStatus } from "@/app/(app)/catalog/catalog-client";
import { SupplierImage } from "@/components/supplier-image";
import { StorageFullNotice } from "@/components/storage-full-notice";
import {
  NOT_UPLOADED_MESSAGE,
  isStorageFullError,
  readJsonOrThrow,
  uploadFilesOneByOne,
} from "@/lib/single-file-upload";

export interface BatchSceneUploadModalProps {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  products: ProductWithDetails[];
  sceneStatusMap: Record<string, ProductSceneStatus>;
  onProductUploaded: (productId: string, addedCount: number) => void;
}

interface RowUploadState {
  status: "idle" | "uploading" | "done" | "error";
  uploadingCount?: number;
  uploadedCount: number;
  error?: string;
  /** Workspace storage quota hit: shown as one notice with a Go to Trash link. */
  storageFull?: { message: string; trashUrl: string | null };
}

function isImageFile(file: File): boolean {
  return (
    file.type.startsWith("image/") ||
    /\.(png|jpe?g|webp|avif|gif)$/i.test(file.name)
  );
}

export function BatchSceneUploadModal({
  open,
  onClose,
  workspaceId,
  products,
  sceneStatusMap,
  onProductUploaded,
}: BatchSceneUploadModalProps) {
  const [filterText, setFilterText] = useState("");
  const [hideCompleted, setHideCompleted] = useState(false);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [rowStates, setRowStates] = useState<Record<string, RowUploadState>>({});
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const activeUploadCount = useMemo(
    () =>
      Object.values(rowStates).filter((s) => s.status === "uploading").length,
    [rowStates]
  );

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && activeUploadCount === 0) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, activeUploadCount, onClose]);

  const orderedProducts = useMemo(() => {
    return [...products].sort((a, b) => a.item_number - b.item_number);
  }, [products]);

  const visibleProducts = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return orderedProducts.filter((p) => {
      const totalScenes = sceneStatusMap[p.id]?.sceneCount ?? 0;
      if (hideCompleted && totalScenes > 0) return false;
      if (!q) return true;
      return (
        (p.title || "").toLowerCase().includes(q) ||
        (p.itemNumberFormatted || "").toLowerCase().includes(q)
      );
    });
  }, [orderedProducts, sceneStatusMap, hideCompleted, filterText]);

  const completedListingsCount = useMemo(
    () =>
      orderedProducts.filter(
        (p) => (sceneStatusMap[p.id]?.sceneCount ?? 0) > 0
      ).length,
    [orderedProducts, sceneStatusMap]
  );

  const sessionUploadedTotal = useMemo(
    () =>
      Object.values(rowStates).reduce(
        (sum, s) => sum + (s.uploadedCount || 0),
        0
      ),
    [rowStates]
  );

  async function handleFilesForProduct(product: ProductWithDetails, fileList: FileList | File[]) {
    const files = Array.from(fileList).filter(isImageFile);
    if (files.length === 0) {
      setRowStates((prev) => ({
        ...prev,
        [product.id]: {
          status: "error",
          uploadedCount: prev[product.id]?.uploadedCount ?? 0,
          error: "Only image files (PNG, JPG, WebP, AVIF) are supported.",
        },
      }));
      return;
    }

    setRowStates((prev) => ({
      ...prev,
      [product.id]: {
        status: "uploading",
        uploadingCount: files.length,
        uploadedCount: prev[product.id]?.uploadedCount ?? 0,
      },
    }));

    try {
      // One file per request (Vercel body limit); stops after a storage-full response.
      const results = await uploadFilesOneByOne(
        files,
        async (file) => {
          const formData = new FormData();
          formData.append("files", file);
          const res = await fetch(
            `/api/workspaces/${workspaceId}/products/${product.id}/scenes/batch-upload`,
            { method: "POST", body: formData }
          );
          const data = await readJsonOrThrow<{ variants?: unknown[] }>(
            res,
            "Upload failed"
          );
          return Array.isArray(data.variants) ? data.variants.length : 1;
        },
        { concurrency: 2 }
      );

      const addedCount = results.reduce((sum, r) => sum + (r.ok ? r.value : 0), 0);
      const fullResult = results.find((r) => !r.ok && isStorageFullError(r.error));
      const storageFull =
        fullResult && !fullResult.ok && isStorageFullError(fullResult.error)
          ? { message: fullResult.error.message, trashUrl: fullResult.error.trashUrl }
          : undefined;
      const failures = results
        .map((r, i) =>
          r.ok
            ? null
            : `${files[i].name}: ${
                isStorageFullError(r.error) ? NOT_UPLOADED_MESSAGE : r.error.message
              }`
        )
        .filter((m): m is string => m !== null);

      setRowStates((prev) => ({
        ...prev,
        [product.id]: {
          status: failures.length > 0 ? "error" : "done",
          uploadedCount: (prev[product.id]?.uploadedCount ?? 0) + addedCount,
          error: failures.length > 0 ? failures.join(" ") : undefined,
          storageFull,
        },
      }));
      if (addedCount > 0) onProductUploaded(product.id, addedCount);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to upload scenes.";
      setRowStates((prev) => ({
        ...prev,
        [product.id]: {
          status: "error",
          uploadedCount: prev[product.id]?.uploadedCount ?? 0,
          error: message,
        },
      }));
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-3 sm:p-6"
      onClick={() => {
        if (activeUploadCount === 0) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-scene-upload-title"
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-card border-2 border-line bg-card text-ink shadow-hard-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b-2 border-line bg-bg-2 px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Upload size={18} className="shrink-0 text-accent" aria-hidden="true" />
              <h2
                id="batch-scene-upload-title"
                className="font-display text-lg font-bold tracking-tight"
              >
                Batch Upload Scenes
              </h2>
              <span className="rounded-full border border-line bg-card px-2 py-0.5 font-mono text-[11px] font-bold">
                {completedListingsCount} / {orderedProducts.length} done
              </span>
              {sessionUploadedTotal > 0 && (
                <span className="rounded-full border border-line bg-ok-bg px-2 py-0.5 font-mono text-[11px] font-bold text-ok-fg">
                  +{sessionUploadedTotal} uploaded
                </span>
              )}
            </div>
            <p className="text-xs text-muted">
              Drop Google Flow images directly onto each listing row — EXIF/C2PA is auto-scrubbed in the background.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (activeUploadCount === 0) onClose();
            }}
            disabled={activeUploadCount > 0}
            aria-label="Close batch scene upload modal"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border-2 border-line bg-card text-ink hover:bg-accent-soft disabled:opacity-50 cursor-pointer"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-hair bg-card px-5 py-3">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter by # or title..."
              className="input h-9 pl-8 text-xs"
            />
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink select-none">
            <input
              type="checkbox"
              checked={hideCompleted}
              onChange={(e) => setHideCompleted(e.target.checked)}
              className="h-4 w-4 accent-accent cursor-pointer"
            />
            <span>Hide completed</span>
          </label>
        </div>

        {/* Listing Rows */}
        <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
          {visibleProducts.length === 0 ? (
            <div className="rounded-card border-2 border-dashed border-hair bg-bg-2 px-6 py-10 text-center">
              <p className="font-display text-sm font-bold text-ink">
                {orderedProducts.length === 0
                  ? "No listings match this batch."
                  : hideCompleted && completedListingsCount === orderedProducts.length
                  ? "All listings in this batch have scenes uploaded!"
                  : "No listings match your filter."}
              </p>
            </div>
          ) : (
            visibleProducts.map((product) => {
              const rowState = rowStates[product.id];
              const totalScenes = sceneStatusMap[product.id]?.sceneCount ?? 0;
              const isUploading = rowState?.status === "uploading";
              const isError = rowState?.status === "error";
              const isDraggingOver = dragOverId === product.id;

              return (
                <div
                  key={product.id}
                  className="flex flex-col gap-3 rounded-card border-2 border-line bg-card p-3 sm:flex-row sm:items-center sm:justify-between shadow-hard-xs"
                >
                  {/* Left: Product identity */}
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <SupplierImage
                      src={product.thumbnailUrl}
                      alt=""
                      className="h-12 w-12 shrink-0 rounded-lg border-2 border-line object-cover"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-control border border-line bg-bg-2 px-1.5 py-0.5 font-mono text-[11px] font-bold">
                          {product.itemNumberFormatted.startsWith("#")
                            ? product.itemNumberFormatted
                            : `#${product.itemNumberFormatted}`}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                            totalScenes > 0
                              ? "border-line bg-ok-bg text-ok-fg"
                              : "border-hair bg-bg-2 text-muted"
                          }`}
                        >
                          {totalScenes > 0 && <Check size={10} aria-hidden="true" />}
                          <span>
                            {totalScenes} {totalScenes === 1 ? "scene" : "scenes"}
                          </span>
                        </span>
                        {rowState && rowState.uploadedCount > 0 && (
                          <span className="rounded-full border border-line bg-accent-soft px-2 py-0.5 font-mono text-[10px] font-bold text-ink">
                            +{rowState.uploadedCount} saved
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">
                          {product.title || "Untitled Product"}
                        </p>
                        <a
                          href={`/studio/${product.id}`}
                          target="_blank"
                          rel="noreferrer"
                          title="Open in Studio"
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:text-ink"
                        >
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      </div>
                      {isError && rowState?.storageFull && (
                        <StorageFullNotice
                          message={rowState.storageFull.message}
                          trashUrl={rowState.storageFull.trashUrl}
                          className="text-xs"
                        />
                      )}
                      {isError && rowState?.error && (
                        <p className="flex items-center gap-1 text-[11px] font-semibold text-danger-fg">
                          <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
                          <span className="truncate">{rowState.error}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: Drop zone + Pick files */}
                  <div className="sm:w-64 shrink-0">
                    <input
                      ref={(el) => {
                        fileInputRefs.current[product.id] = el;
                      }}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          void handleFilesForProduct(product, e.target.files);
                        }
                        e.target.value = "";
                      }}
                    />
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => fileInputRefs.current[product.id]?.click()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          fileInputRefs.current[product.id]?.click();
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (dragOverId !== product.id) {
                          setDragOverId(product.id);
                        }
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (dragOverId === product.id) {
                          setDragOverId(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDragOverId(null);
                        if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                          void handleFilesForProduct(product, e.dataTransfer.files);
                        }
                      }}
                      className={`flex min-h-[54px] cursor-pointer items-center justify-center gap-2 rounded-control border-2 border-dashed px-3 py-2 text-xs font-semibold transition ${
                        isDraggingOver
                          ? "border-accent bg-accent-soft text-ink"
                          : isUploading
                          ? "border-line bg-bg-2 text-ink"
                          : "border-line bg-bg-2/60 text-muted hover:border-ink hover:bg-accent-soft/40 hover:text-ink"
                      }`}
                    >
                      {isUploading ? (
                        <>
                          <Loader2 size={14} className="animate-spin text-accent" aria-hidden="true" />
                          <span>Scrubbing {rowState?.uploadingCount ?? ""}...</span>
                        </>
                      ) : (
                        <>
                          <ImagePlus size={14} className="shrink-0" aria-hidden="true" />
                          <span>Drop Flow images or pick</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t-2 border-line bg-bg-2 px-5 py-3">
          <div className="text-xs text-muted">
            {activeUploadCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                <span>
                  Uploading {activeUploadCount} listing{activeUploadCount === 1 ? "" : "s"}...
                </span>
              </span>
            ) : (
              <span>Drag images directly from Chrome downloads onto any row.</span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={activeUploadCount > 0}
            className="btn-primary min-h-[36px] px-4 text-xs disabled:opacity-50"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
