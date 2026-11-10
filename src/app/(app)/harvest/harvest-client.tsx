"use client";

import { useState, useRef, useTransition } from "react";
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
} from "lucide-react";

interface QueueItem {
  id: string;
  url: string;
  status: "done" | "running" | "failed" | "wait";
  note: string;
  tag: string;
}

export function HarvestClientView({
  workspaceId,
  shopProfileId,
  nextItemNumber,
}: {
  workspaceId: string;
  shopProfileId: string;
  nextItemNumber: number;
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

  // Queue simulation / integration
  const [queueItems, setQueueItems] = useState<QueueItem[]>([
    {
      id: "1",
      url: "aliexpress.com/item/1005005931047728.html",
      status: "done",
      note: "Sent as #032 · M 6 · V 4 · D 18",
      tag: "#032",
    },
    {
      id: "2",
      url: "aliexpress.com/item/3256805740019931.html",
      status: "done",
      note: "Sent as #033 · M 5 · V 9 · D 11",
      tag: "#033",
    },
    {
      id: "3",
      url: "aliexpress.com/item/1005006104772210.html",
      status: "failed",
      note: "Slider check shown. Solve it in the tab, then retry.",
      tag: "Retry",
    },
    {
      id: "4",
      url: "aliexpress.com/item/1005006213884512.html",
      status: "running",
      note: "Scrolling for description images · 14 found",
      tag: "Tab open",
    },
    {
      id: "5",
      url: "aliexpress.com/item/1005006630018874.html",
      status: "wait",
      note: "Waiting",
      tag: "Next",
    },
  ]);

  // Raw photo dropzone state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [workingTitle, setWorkingTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [referenceIndex, setReferenceIndex] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  function handleFilesSelected(newFiles: FileList | null) {
    if (!newFiles) return;
    const array = Array.from(newFiles).filter((f) =>
      f.type.startsWith("image/")
    );
    setDroppedFiles((prev) => [...prev, ...array].slice(0, 48));
  }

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

    setIsUploading(true);
    setUploadError(null);
    setUploadSuccess(null);

    try {
      const formData = new FormData();
      formData.append("shopProfileId", shopProfileId);
      formData.append("title", workingTitle || "Manual Supplier Product");
      formData.append("notes", notes);
      formData.append("referenceIndex", String(referenceIndex));

      droppedFiles.forEach((file) => {
        formData.append("files", file);
      });

      const res = await fetch(`/api/workspaces/${workspaceId}/products/upload`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || "Upload failed");
      }

      const data = await res.json();
      setUploadSuccess(`Product created as ${data.itemNumber}! Stored in R2.`);
      setDroppedFiles([]);
      setWorkingTitle("");
      setNotes("");

      startTransition(() => {
        router.refresh();
      });
    } catch (err: unknown) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to upload photos"
      );
    } finally {
      setIsUploading(false);
    }
  }

  function handleStartHarvest() {
    if (validCount === 0) return;

    // Send to Chrome Extension if available via window messaging
    if (typeof window !== "undefined") {
      window.postMessage(
        {
          type: "STUDIO_HARVEST_BULK",
          urls: validAliLinks,
        },
        "*"
      );
    }

    // Add to local state for live feedback
    const newQueueItems: QueueItem[] = validAliLinks.map((url, idx) => ({
      id: `new-${idx}-${Date.now()}`,
      url: url.replace(/^https?:\/\//, ""),
      status: idx === 0 ? "running" : "wait",
      note: idx === 0 ? "Opening tab via extension..." : "Waiting",
      tag: idx === 0 ? "Tab open" : "Next",
    }));

    setQueueItems((prev) => [...newQueueItems, ...prev]);
    setPasteText("");
    setQueueRunning(true);
  }

  const nextFormatted = `#${String(nextItemNumber).padStart(3, "0")}`;

  return (
    <div className="flex flex-col gap-6">
      {/* Page Title */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight">
            Add Products
          </h1>
          <p className="text-sm text-muted">
            Bulk Harvest AliExpress URLs via extension or upload raw supplier
            photos directly to Cloudflare R2
          </p>
        </div>
        <Link href="/catalog" className="btn-secondary flex items-center gap-1.5">
          <span>Back to Catalog</span>
          <ArrowRight size={14} />
        </Link>
      </div>

      {/* TOP SECTION: BULK HARVEST QUEUE (SPLIT PANE) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Left Card: Paste Box */}
        <section className="card flex flex-col gap-4 p-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-line bg-accent font-bold text-ink">
              <LinkIcon size={16} />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold">
                Paste AliExpress URLs
              </h2>
              <span className="text-xs text-muted">
                Paste one or multiple links from your supplier
              </span>
            </div>
          </div>

          <textarea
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
            <label className="flex items-center gap-2 cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={queueScenes}
                onChange={(e) => setQueueScenes(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              <span>Also generate 4 scenes each (16 credits per product)</span>
            </label>
          </div>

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

        {/* Right Card: Live Queue Display */}
        <section className="card flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b-2 border-line p-4">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-bold">Live queue</h2>
              <span className="font-mono text-xs text-muted">
                {queueItems.filter((i) => i.status === "done").length} of{" "}
                {queueItems.length} · ~3 min left
              </span>
            </div>
            <button
              onClick={() => setQueueRunning(!queueRunning)}
              className="btn-secondary min-h-[34px] px-3 text-xs flex items-center gap-1.5"
            >
              {queueRunning ? <Pause size={14} /> : <Play size={14} />}
              <span>{queueRunning ? "Pause" : "Resume"}</span>
            </button>
          </div>

          <div className="p-4 pb-2">
            <div className="h-2.5 overflow-hidden rounded-full border-2 border-line bg-bg-2">
              <div
                className="h-full border-r-2 border-line bg-accent transition-all duration-300"
                style={{
                  width: `${Math.round(
                    (queueItems.filter((i) => i.status === "done").length /
                      queueItems.length) *
                      100
                  )}%`,
                }}
              />
            </div>
          </div>

          <div className="flex flex-1 flex-col divide-y divide-hair overflow-y-auto max-h-80">
            {queueItems.map((q) => {
              const isDone = q.status === "done";
              const isRunning = q.status === "running";
              const isFailed = q.status === "failed";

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
                  <span
                    className={`font-mono text-xs font-bold ${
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
      </div>

      {/* BOTTOM SECTION: RAW PHOTO DROPZONE (Cloudflare R2) */}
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
              Drop raw photos here to create a new product. Stored in Cloudflare R2
              with 0 MB cloud bucket egress.
            </span>
          </div>
        </div>

        {uploadSuccess && (
          <div className="flex items-center gap-2 rounded-lg border-2 border-line bg-ok-bg p-3 text-sm font-semibold text-ok-fg">
            <Check size={18} />
            <span>{uploadSuccess}</span>
          </div>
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
                Drag photos here or <span className="underline">browse</span>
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

            <button
              type="submit"
              disabled={isUploading || droppedFiles.length === 0}
              className="mt-auto flex items-center justify-center gap-2 rounded-control border-2 border-line bg-ink py-3 font-display font-bold text-bg shadow-hard-md transition disabled:opacity-50"
            >
              {isUploading ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>Uploading to R2...</span>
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
    </div>
  );
}
