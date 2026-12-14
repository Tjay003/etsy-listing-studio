"use client";

import { useState, useRef, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Link as LinkIcon,
  Play,
  Pause,
  Upload,
  Check,
  AlertCircle,
  Loader2,
  FileImage,
  ArrowRight,
  RotateCcw,
  Trash2,
  Puzzle,
} from "lucide-react";
import { useExtensionStatus } from "@/hooks/use-extension-status";
import ExtensionSetupModal from "../_components/extension-setup-modal";
import {
  STUDIO_QUEUE_MESSAGE_TYPES,
  buildHarvestBulkMessage,
  parseQueueStateMessage,
  toQueueItemViews,
  type QueueItemView,
} from "@/lib/harvest-queue-bridge";
import {
  NOT_UPLOADED_MESSAGE,
  OVERSIZE_UPLOAD_MESSAGE,
  findOversizedFile,
  isStorageFullError,
  readJsonOrThrow,
  uploadFilesOneByOne,
} from "@/lib/single-file-upload";
import { StorageFullNotice } from "@/components/storage-full-notice";

export function HarvestClientView({
  workspaceId,
  shopProfileId,
  nextItemNumber,
  billingEnabled = false,
  scenesEnabled = true,
}: {
  workspaceId: string;
  shopProfileId: string;
  nextItemNumber: number;
  billingEnabled?: boolean;
  scenesEnabled?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Bulk paste state
  const [pasteText, setPasteText] = useState("");
  const [queueCopy, setQueueCopy] = useState(true);
  const [queueScenes, setQueueScenes] = useState(false);
  const [queueRunning, setQueueRunning] = useState(false);

  // Parse links live
  const rawLines = pasteText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const validAliLinks = rawLines.filter((l) => l.includes("aliexpress"));
  const validCount = validAliLinks.length;

  // Live queue hydrated from the Chrome extension via studio-bridge.js
  const { isConnected: extensionConnected, version: extensionVersion } =
    useExtensionStatus();
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [queueItems, setQueueItems] = useState<QueueItemView[]>([]);
  const [extensionError, setExtensionError] = useState<string | null>(null);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.source !== window) return;
      const state = parseQueueStateMessage(event.data);
      if (state) {
        setQueueItems(toQueueItemViews(state.items));
        setQueueRunning(state.status === "running");
        return;
      }
      if (event.data?.type === "STUDIO_QUEUE_ERROR") {
        setExtensionError(String(event.data.error ?? "Extension error"));
      }
    };
    window.addEventListener("message", handler);
    window.postMessage({ type: STUDIO_QUEUE_MESSAGE_TYPES.getState }, "*");
    return () => window.removeEventListener("message", handler);
  }, []);

  function sendQueueCommand(type: string) {
    setExtensionError(null);
    window.postMessage({ type }, "*");
  }

  const doneCount = queueItems.filter((i) => i.status === "done").length;
  const failedCount = queueItems.filter((i) => i.status === "failed").length;

  // Raw photo dropzone state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [showOptionalFields, setShowOptionalFields] = useState(false);
  const [workingTitle, setWorkingTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [referenceIndex, setReferenceIndex] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<{
    message: string;
    productId?: string;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState<{
    message: string;
    trashUrl: string | null;
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);

  function handleFilesSelected(newFiles: FileList | File[] | null) {
    if (!newFiles) return;
    const array = Array.from(newFiles).filter((f) =>
      f.type.startsWith("image/")
    );
    if (array.length > 0) {
      setShowOptionalFields(true);
    }
    setDroppedFiles((prev) => [...prev, ...array].slice(0, 48));
  }

  // Ctrl+V anywhere on the page adds copied images to the photo dropzone.
  // Text pastes (e.g. URLs into the batch box) are left alone.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const images = Array.from(e.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith("image/")
      );
      if (images.length === 0) return;
      e.preventDefault();
      // Clipboard images are all named "image.png"; give each a unique name.
      const stamp = Date.now();
      const named = images.map((f, i) => {
        const ext = f.type.split("/")[1] || "png";
        return new File([f], `pasted-${stamp}-${i + 1}.${ext}`, { type: f.type });
      });
      handleFilesSelected(named);
      setUploadError(null);
      setStorageFull(null);
      document
        .getElementById("dropzone")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    handleFilesSelected(e.dataTransfer.files);
  }

  async function handleCreateManualProduct(e: React.FormEvent) {
    e.preventDefault();
    if (droppedFiles.length === 0) {
      setUploadError("Please select at least one photo file.");
      return;
    }

    const oversized = findOversizedFile(droppedFiles);
    if (oversized) {
      setUploadError(`${oversized.name}: ${OVERSIZE_UPLOAD_MESSAGE}`);
      return;
    }

    setIsUploading(true);
    setUploadError(null);
    setStorageFull(null);
    setUploadSuccess(null);
    setUploadProgress({ done: 0, total: droppedFiles.length });

    try {
      // Vercel caps request bodies at 4.5 MB: create the product with the
      // first photo, then add the rest one request each.
      const [first, ...rest] = droppedFiles;
      const formData = new FormData();
      formData.append("shopProfileId", shopProfileId);
      formData.append("title", workingTitle || "Manual Supplier Product");
      formData.append("notes", notes);
      formData.append("referenceIndex", "0");
      formData.append("files", first);

      const res = await fetch(`/api/workspaces/${workspaceId}/products/upload`, {
        method: "POST",
        body: formData,
      });
      const data = await readJsonOrThrow<{
        itemNumber: string;
        product?: { id: string };
      }>(res, "Upload failed");
      const productId = data.product?.id;
      if (!productId) throw new Error("Upload failed: no product returned");
      setUploadProgress({ done: 1, total: droppedFiles.length });

      let done = 1;
      const results = await uploadFilesOneByOne(
        rest,
        async (file, i) => {
          const sortIndex = i + 1;
          const imageForm = new FormData();
          imageForm.append("file", file);
          imageForm.append("sortIndex", String(sortIndex));
          if (sortIndex === referenceIndex) {
            imageForm.append("setAsReference", "true");
          }
          const imageRes = await fetch(
            `/api/workspaces/${workspaceId}/products/${productId}/images`,
            { method: "POST", body: imageForm }
          );
          return readJsonOrThrow(imageRes, "Photo upload failed");
        },
        {
          concurrency: 2,
          onSettled: () => {
            done++;
            setUploadProgress({ done, total: droppedFiles.length });
          },
        }
      );

      // Storage full: show the notice once, list the unsent photos as not uploaded.
      const fullError = results.find(
        (r) => !r.ok && isStorageFullError(r.error)
      );
      if (fullError && !fullError.ok && isStorageFullError(fullError.error)) {
        setStorageFull({
          message: fullError.error.message,
          trashUrl: fullError.error.trashUrl,
        });
      }
      const failed = results
        .map((r, i) =>
          r.ok
            ? null
            : `${rest[i].name}: ${
                isStorageFullError(r.error) ? NOT_UPLOADED_MESSAGE : r.error.message
              }`
        )
        .filter((m): m is string => m !== null);
      if (failed.length > 0) {
        setUploadError(
          `${failed.length} of ${droppedFiles.length} photos failed. ${failed.join(" ")}`
        );
      }

      setUploadSuccess({
        message:
          failed.length > 0
            ? `Product created as ${data.itemNumber} with ${droppedFiles.length - failed.length} photos.`
            : `Product created as ${data.itemNumber}! Ready in Catalog.`,
        productId,
      });
      setDroppedFiles([]);
      setWorkingTitle("");
      setNotes("");

      startTransition(() => {
        router.refresh();
      });
    } catch (err: unknown) {
      if (isStorageFullError(err)) {
        // No product was created: the server checks the quota first.
        setStorageFull({ message: err.message, trashUrl: err.trashUrl });
      } else {
        setUploadError(
          err instanceof Error ? err.message : "Failed to upload photos"
        );
      }
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
    }
  }

  function handleStartHarvest() {
    if (validCount === 0) return;
    if (!extensionConnected) {
      setSetupModalOpen(true);
      return;
    }

    setExtensionError(null);
    window.postMessage(buildHarvestBulkMessage(validAliLinks, queueCopy), "*");
    setPasteText("");
  }
  const nextFormatted = `#${String(nextItemNumber).padStart(3, "0")}`;

  return (
    <div className="flex flex-col gap-6">
      {/* Page Title */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-bold tracking-tight">
            Add Products
          </h1>
          <p className="text-sm text-muted">
            Bulk Harvest AliExpress URLs via extension or upload raw supplier
            photos — Ready in Catalog
          </p>
        </div>
        <Link href="/catalog" className="btn-secondary flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <span>Back to Catalog</span>
          <ArrowRight size={14} />
        </Link>
      </div>

      {/* TOP SECTION: BULK HARVEST QUEUE (SPLIT PANE) */}
      <div
        className={`grid grid-cols-1 gap-6 ${
          queueItems.length > 0 ? "lg:grid-cols-2" : ""
        }`}
      >
        {/* Left Card: Paste Box */}
        <section className="card flex flex-col gap-4 p-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-line bg-accent font-bold text-ink">
              <LinkIcon size={16} />
            </span>
            <div>
              <h2 id="harvest-paste-heading" className="font-display text-lg font-bold">
                Paste AliExpress URLs
              </h2>
              <span className="text-xs text-muted">
                Paste one or multiple links from your supplier
              </span>
            </div>
          </div>

          {!extensionConnected && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border-2 border-line bg-bg-2 p-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="h-2 w-2 shrink-0 rounded-full bg-warn-fg" />
                <span className="font-semibold text-ink">
                  Browser extension not detected. Install it to run Bulk Harvest.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSetupModalOpen(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control border-2 border-line bg-card px-2.5 font-display text-xs font-bold text-ink shadow-hard-xs hover:bg-bg cursor-pointer"
              >
                <Puzzle size={13} />
                <span>Set up Extension</span>
              </button>
            </div>
          )}

          <textarea
            aria-labelledby="harvest-paste-heading"
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="https://www.aliexpress.com/item/1005006213884512.html&#10;https://www.aliexpress.us/item/3256805740019931.html"
            rows={6}
            className="input font-mono text-xs"
          />

          <div className="flex flex-col gap-2 rounded-lg border border-hair bg-bg-2 p-3 text-xs">
            <label className="flex items-center gap-2 cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={queueCopy}
                onChange={(e) => setQueueCopy(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              <span>Queue vision copy for each product when it lands</span>
            </label>
            {scenesEnabled ? (
              <label className="flex flex-wrap items-center gap-2 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={queueScenes}
                  onChange={(e) => setQueueScenes(e.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
                <span>
                  Also generate 4 scenes each
                  {billingEnabled ? " (16 credits per product)" : ""}
                </span>
              </label>
            ) : (
              <p className="m-0 text-[11px] text-muted">
                Scene generation is paused until an image API key is configured.
              </p>
            )}
          </div>

          {queueItems.length === 0 && extensionError && (
            <div className="flex items-center gap-2 rounded-lg border-2 border-line bg-danger-bg p-2 text-xs font-semibold text-danger-fg">
              <AlertCircle size={14} />
              <span>{extensionError}</span>
            </div>
          )}

          <div className="mt-auto flex flex-wrap items-center gap-3">
            <button
              onClick={handleStartHarvest}
              disabled={validCount === 0}
              className="btn-primary flex items-center gap-2 disabled:opacity-50"
            >
              <Play size={16} />
              <span>
                Start harvest · {validCount} {validCount === 1 ? "link" : "links"}
              </span>
            </button>
            <span className="text-xs leading-snug text-muted max-w-xs">
              Runs in background tabs through your extension. Keep Chrome open;
              you can keep working here.
            </span>
          </div>
        </section>

        {/* Right Card: Live Queue Display (only shown when queue has items) */}
        {queueItems.length > 0 && (
          <section className="card flex flex-col overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line p-4">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-bold">Live queue</h2>
                <span className="font-mono text-xs text-muted whitespace-nowrap">
                  {doneCount} of {queueItems.length}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() =>
                    sendQueueCommand(
                      queueRunning
                        ? STUDIO_QUEUE_MESSAGE_TYPES.pause
                        : STUDIO_QUEUE_MESSAGE_TYPES.resume
                    )
                  }
                  disabled={queueItems.length === 0}
                  className="btn-secondary min-h-[34px] px-3 text-xs flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  {queueRunning ? <Pause size={14} /> : <Play size={14} />}
                  <span>{queueRunning ? "Pause" : "Resume"}</span>
                </button>
                <button
                  onClick={() => sendQueueCommand(STUDIO_QUEUE_MESSAGE_TYPES.retry)}
                  disabled={failedCount === 0}
                  className="btn-secondary min-h-[34px] px-3 text-xs flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <RotateCcw size={14} />
                  <span>Retry failed</span>
                </button>
                <button
                  onClick={() => sendQueueCommand(STUDIO_QUEUE_MESSAGE_TYPES.clear)}
                  disabled={queueItems.length === 0}
                  className="btn-secondary min-h-[34px] px-3 text-xs flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <Trash2 size={14} />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            <div className="p-4 pb-2">
              <div className="h-2.5 overflow-hidden rounded-full border-2 border-line bg-bg-2">
                <div
                  className="h-full border-r-2 border-line bg-accent transition-all duration-300"
                  style={{
                    width: `${Math.round(
                      queueItems.length === 0
                        ? 0
                        : (doneCount / queueItems.length) * 100
                    )}%`,
                  }}
                />
              </div>
            </div>

            {extensionError && (
              <div className="mx-4 mb-2 flex items-center gap-2 rounded-lg border-2 border-line bg-danger-bg p-2 text-xs font-semibold text-danger-fg">
                <AlertCircle size={14} />
                <span>{extensionError}</span>
              </div>
            )}

            <div className="flex flex-1 flex-col divide-y divide-hair overflow-y-auto max-h-80">
              {queueItems.map((q) => {
                const isDone = q.status === "done";
                const isRunning = q.status === "running";
                const isFailed = q.status === "failed";
                const queueProductId = (q as QueueItemView & { productId?: string }).productId;

                return (
                  <div
                    key={q.id}
                    className={`flex items-center gap-3 p-3 transition ${
                      isRunning ? "bg-accent-soft" : ""
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line text-xs font-bold ${
                        isDone
                          ? "bg-ok-bg text-ok-fg"
                          : isRunning
                          ? "bg-accent text-ink"
                          : isFailed
                          ? "bg-danger-bg text-danger-fg"
                          : "bg-bg-2 text-muted"
                      }`}
                    >
                      {isDone ? (
                        <Check size={12} />
                      ) : isRunning ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : isFailed ? (
                        <AlertCircle size={12} />
                      ) : (
                        "·"
                      )}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate font-mono text-xs font-medium text-ink">
                        {q.url}
                      </span>
                      <span className="text-xs text-muted">{q.note}</span>
                    </div>
                    {isDone && queueProductId && (
                      <Link
                        href={`/studio/${queueProductId}`}
                        className="shrink-0 whitespace-nowrap font-mono text-xs font-bold text-accent-text hover:underline"
                      >
                        Open in Studio →
                      </Link>
                    )}
                    <span
                      className={`shrink-0 whitespace-nowrap font-mono text-xs font-bold ${
                        isFailed
                          ? "text-danger-fg underline cursor-pointer"
                          : isRunning
                          ? "text-accent-text"
                          : "text-muted"
                      }`}
                    >
                      {q.tag}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* BOTTOM SECTION: RAW PHOTO DROPZONE */}
      <section id="dropzone" className="card flex flex-col gap-5 p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border-2 border-line bg-bg-2">
            <Upload size={18} />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold">
              Supplier sent photos instead?
            </h2>
            <span className="text-xs text-muted">
              Drop or paste raw photos here to create a new product. Ready in Catalog as
              soon as upload finishes.
            </span>
          </div>
        </div>

        {uploadSuccess && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border-2 border-line bg-ok-bg p-3 text-sm font-semibold text-ok-fg">
            <Check size={18} />
            <span>{uploadSuccess.message}</span>
            {uploadSuccess.productId && (
              <Link
                href={`/studio/${uploadSuccess.productId}`}
                className="ml-auto inline-flex items-center whitespace-nowrap font-mono text-xs font-bold underline"
              >
                Open in Studio →
              </Link>
            )}
          </div>
        )}

        {storageFull && (
          <StorageFullNotice
            message={storageFull.message}
            trashUrl={storageFull.trashUrl}
          />
        )}

        {uploadError && (
          <div className="flex items-center gap-2 rounded-lg border-2 border-line bg-danger-bg p-3 text-sm font-semibold text-danger-fg">
            <AlertCircle size={18} />
            <span>{uploadError}</span>
          </div>
        )}

        <form
          onSubmit={handleCreateManualProduct}
          className="grid grid-cols-1 gap-6 lg:grid-cols-3"
        >
          {/* Dropzone Area (Span 2) */}
          <div className="flex flex-col gap-4 lg:col-span-2">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[180px] cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line bg-accent-soft p-6 text-center transition hover:bg-bg-2"
            >
              <Upload size={32} className="text-ink" />
              <span className="font-display text-base font-bold text-ink">
                Drag photos here, paste with Ctrl+V, or{" "}
                <span className="underline">browse</span>
              </span>
              <span className="font-mono text-xs text-muted">
                JPG · PNG · WEBP · up to 48 images
              </span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*"
                onChange={(e) => handleFilesSelected(e.target.files)}
                className="hidden"
              />
            </div>

            {/* Preview Dropped Files */}
            {droppedFiles.length > 0 && (
              <div className="flex flex-wrap gap-2.5">
                {droppedFiles.map((f, idx) => (
                  <div
                    key={idx}
                    className="relative flex h-16 w-16 items-end rounded-lg border-2 border-line bg-card p-1 shadow-hard-sm"
                  >
                    <span className="rounded border border-line bg-card px-1 font-mono text-[9px] font-bold">
                      {idx === referenceIndex ? "1 REF" : idx + 1}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Form Fields & Submit Button */}
          <div className="flex flex-col gap-4">
            {droppedFiles.length === 0 && (
              <button
                type="button"
                onClick={() => setShowOptionalFields((prev) => !prev)}
                className="btn-secondary justify-between text-xs"
              >
                <span>Add optional notes &amp; reference</span>
                <span className="font-mono text-muted">
                  {showOptionalFields ? "−" : "+"}
                </span>
              </button>
            )}

            {(showOptionalFields || droppedFiles.length > 0) && (
              <>
                <label className="flex flex-col gap-1.5 text-xs font-bold text-ink">
                  <span>Working title (optional)</span>
                  <input
                    type="text"
                    value={workingTitle}
                    onChange={(e) => setWorkingTitle(e.target.value)}
                    placeholder="Hand-poured candle tin, amber glass"
                    className="input font-medium"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-ink">
                  <span>Notes for the copywriter</span>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Supplier says 8 oz soy wax, cotton wick. No text listing."
                    rows={3}
                    className="input font-medium"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-ink">
                  <span>Reference photo</span>
                  <select
                    value={referenceIndex}
                    onChange={(e) => setReferenceIndex(Number(e.target.value))}
                    className="select"
                  >
                    {droppedFiles.length === 0 ? (
                      <option value={0}>First photo uploaded</option>
                    ) : (
                      droppedFiles.map((f, i) => (
                        <option key={i} value={i}>
                          Photo #{i + 1} ({f.name})
                        </option>
                      ))
                    )}
                  </select>
                </label>
              </>
            )}

            <button
              type="submit"
              disabled={isUploading || droppedFiles.length === 0}
              className="mt-auto flex items-center justify-center gap-2 rounded-control border-2 border-line bg-ink py-3 font-display font-bold text-bg shadow-hard-md transition disabled:opacity-50"
            >
              {isUploading ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span aria-live="polite">
                    {uploadProgress
                      ? `Uploading ${uploadProgress.done} of ${uploadProgress.total} photos...`
                      : "Uploading..."}
                  </span>
                </>
              ) : (
                <>
                  <Upload size={18} />
                  <span>Create product {nextFormatted}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </section>

      <ExtensionSetupModal
        open={setupModalOpen}
        onClose={() => setSetupModalOpen(false)}
        isConnected={extensionConnected}
        version={extensionVersion}
      />
    </div>
  );
}
