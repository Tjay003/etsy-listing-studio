"use client";

import React, { useState, useRef, ChangeEvent, DragEvent } from "react";
import {
  ShieldCheck,
  Upload,
  ArrowRight,
  Check,
  Download,
  Archive,
  Loader2,
  FileSearch,
  Sparkles,
} from "lucide-react";
import { ScrubAudit, formatBytes } from "@/services/image-metadata-types";
import { ForensicsAuditModal } from "@/components/forensics-audit-modal";
import JSZip from "jszip";

interface ScrubbedFileItem {
  id: string;
  original_name: string;
  clean_name: string;
  mime_type: string;
  data_base64: string;
  data_url: string;
  audit: ScrubAudit;
  bg?: string;
}

export default function ScrubberPage() {
  const [outputFormat, setOutputFormat] = useState<string>("keep");
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scrubbedFiles, setScrubbedFiles] = useState<ScrubbedFileItem[]>([]);
  const [selectedAuditItem, setSelectedAuditItem] = useState<ScrubbedFileItem | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const totalMetadataRemovedBytes = scrubbedFiles.reduce(
    (acc, f) => acc + (f.audit.before_metadata_bytes || 0),
    0,
  );

  const handleFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    setIsProcessing(true);
    setError(null);

    try {
      const formData = new FormData();
      Array.from(files).forEach((file) => {
        formData.append("files", file);
      });
      formData.append("output_format", outputFormat);

      const res = await fetch("/api/scrubber", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP error ${res.status}`);
      }

      const data = await res.json();
      const newItems: ScrubbedFileItem[] = data.files.map((f: any, idx: number) => ({
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        original_name: f.original_name,
        clean_name: f.clean_name,
        mime_type: f.mime_type,
        data_base64: f.data_base64,
        data_url: f.data_url,
        audit: f.audit,
      }));

      setScrubbedFiles((prev) => [...newItems, ...prev]);
    } catch (err: any) {
      setError(err?.message || "Failed to process files");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer?.files) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      handleFiles(e.target.files);
    }
  };

  const handleDownloadSingle = (item: ScrubbedFileItem) => {
    const a = document.createElement("a");
    a.href = item.data_url;
    a.download = item.clean_name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadAllZip = async () => {
    if (scrubbedFiles.length === 0) return;
    const zip = new JSZip();

    for (const item of scrubbedFiles) {
      const fileBytes = Uint8Array.from(atob(item.data_base64), (c) => c.charCodeAt(0));
      zip.file(item.clean_name, fileBytes);
    }

    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sanitized_assets.zip";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Preset demo generator for quick testing
  const handleLoadDemoFiles = async () => {
    setIsProcessing(true);
    setError(null);
    try {
      // Create a 1x1 base pixel blob to send
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#F1641E";
        ctx.fillRect(0, 0, 64, 64);
      }
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.9));
      const demoFile1 = new File([blob], "hero-lifestyle-final.jpg", { type: "image/jpeg" });
      const demoFile2 = new File([blob], "mug-scene-edit.png", { type: "image/png" });
      await handleFiles([demoFile1, demoFile2]);
    } catch {
      setError("Unable to generate demo preview");
      setIsProcessing(false);
    }
  };

  return (
    <main className="flex w-full max-w-[1240px] flex-1 flex-col gap-5 p-4 sm:p-7">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 font-display text-3xl font-bold tracking-tight sm:text-[32px]">
            Quick Metadata Cleaner
          </h1>
          <span className="max-w-[640px] text-sm leading-relaxed text-muted">
            Strip C2PA, XMP, EXIF, IPTC and color-profile chunks from any image, including ones made outside the studio. Free, no credits used.
          </span>
        </div>
        <span className="inline-flex h-[30px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border-[1.5px] border-line bg-card px-3 font-mono text-xs font-semibold">
          PNG · JPEG · WEBP
        </span>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-xl border-2 border-line bg-danger-bg p-4 font-mono text-xs text-danger-fg shadow-hard-sm">
          <span>⚠️ {error}</span>
          <button onClick={() => setError(null)} className="font-bold underline">Dismiss</button>
        </div>
      )}

      {/* Neobrutalist Dropzone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex min-h-[220px] flex-wrap items-center justify-center gap-7 rounded-[18px] border-3 border-dashed border-line bg-card p-7 transition-all ${
          isDragging ? "bg-accent-soft shadow-[6px_6px_0_var(--accent)]" : "shadow-[5px_5px_0_var(--accent)]"
        }`}
      >
        <span className="flex h-[88px] w-[88px] items-center justify-center rounded-[20px] border-2 border-line bg-accent text-accent-on shadow-hard-md">
          {isProcessing ? (
            <Loader2 size={44} className="animate-spin text-ink" />
          ) : (
            <ShieldCheck size={44} strokeWidth={2} />
          )}
        </span>

        <div className="flex flex-col gap-2.5">
          <span className="font-display text-2xl font-bold leading-tight sm:text-[26px]">
            {isProcessing ? "Scrubbing image metadata..." : "Drop images to scrub"}
          </span>
          <span className="text-sm text-muted">
            Up to 50 files at once. Each one is decoded to raw pixels and re-encoded fresh.
          </span>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <input
              type="file"
              ref={fileInputRef}
              multiple
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileInputChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-[44px] items-center gap-2 rounded-control border-2 border-line bg-ink px-4 text-sm font-bold text-bg shadow-hard-sm transition-transform active:translate-x-[1px] active:translate-y-[1px]"
            >
              <Upload size={17} />
              Choose files
            </button>

            <label className="inline-flex h-[44px] items-center gap-2 rounded-control border-2 border-line bg-bg px-3 text-xs font-semibold text-ink">
              Output
              <select
                value={outputFormat}
                onChange={(e) => setOutputFormat(e.target.value)}
                className="cursor-pointer border-0 bg-transparent text-xs font-bold text-ink outline-none"
              >
                <option value="keep">Keep format</option>
                <option value="jpeg">JPEG q95</option>
                <option value="png">PNG</option>
                <option value="webp">WEBP</option>
              </select>
            </label>

            {scrubbedFiles.length === 0 && (
              <button
                type="button"
                onClick={handleLoadDemoFiles}
                disabled={isProcessing}
                className="inline-flex h-[44px] items-center gap-1.5 rounded-control border-2 border-line bg-card px-3.5 text-xs font-semibold text-muted shadow-hard-sm hover:text-ink active:translate-x-[1px] active:translate-y-[1px]"
              >
                <Sparkles size={14} className="text-accent" />
                Test with sample
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Scrubbed Results Table (Screen 09) */}
      {scrubbedFiles.length > 0 && (
        <section className="overflow-hidden rounded-card border-2 border-line bg-card shadow-hard-md">
          {/* Table Header Row */}
          <div className="flex flex-wrap items-center gap-3 border-b-2 border-line p-3.5 sm:px-4.5">
            <h2 className="m-0 font-display text-lg font-bold">
              {scrubbedFiles.length} file{scrubbedFiles.length > 1 ? "s" : ""} scrubbed
            </h2>
            <span className="inline-flex items-center rounded-full border-[1.5px] border-line bg-ok-bg px-2.5 py-1 font-mono text-xs font-semibold text-ok-fg">
              {formatBytes(totalMetadataRemovedBytes)} metadata removed
            </span>

            <button
              type="button"
              onClick={handleDownloadAllZip}
              className="ml-auto inline-flex h-[42px] shrink-0 whitespace-nowrap items-center gap-2 rounded-control border-2 border-line bg-accent px-3.5 text-xs font-bold text-accent-on shadow-hard-sm transition-transform hover:brightness-105 active:translate-x-[1px] active:translate-y-[1px]"
            >
              <Archive size={16} />
              Download all clean (.zip)
            </button>
          </div>

          {/* Compact Card List (< lg) */}
          <div className="divide-y divide-hair lg:hidden">
            {scrubbedFiles.map((file) => (
              <div
                key={file.id}
                className="flex flex-col gap-3 p-3.5 sm:p-4 hover:bg-bg/50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <div className="relative flex h-11 w-11 shrink-0 overflow-hidden rounded-lg border-2 border-line bg-bg-2">
                      {file.data_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={file.data_url}
                          alt={file.original_name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center font-mono text-xs">
                          IMG
                        </div>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span
                        className="truncate font-mono text-xs font-semibold text-ink"
                        title={file.original_name}
                      >
                        {file.original_name}
                      </span>
                      <span className="font-mono text-[11px] text-muted">
                        {file.audit.output_format.toUpperCase()} · {file.audit.width}×{file.audit.height}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedAuditItem(file)}
                      title="View forensics audit"
                      aria-label={`View audit for ${file.original_name}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border-2 border-line bg-card px-2.5 text-xs font-semibold text-ink transition-transform hover:bg-bg-2 active:translate-x-[1px] active:translate-y-[1px]"
                    >
                      <FileSearch size={14} />
                      <span>Audit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDownloadSingle(file)}
                      title="Download clean asset"
                      aria-label={`Download ${file.clean_name}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border-2 border-line bg-card px-2.5 text-xs font-semibold text-ink transition-transform hover:bg-bg-2 active:translate-x-[1px] active:translate-y-[1px]"
                    >
                      <Download size={14} />
                      <span>Download</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {file.audit.detected_chunks.length > 0 ? (
                    file.audit.detected_chunks.map((chunk, ci) => {
                      const isDanger =
                        chunk.toLowerCase().includes("c2pa") ||
                        chunk.includes("trainedAlgorithmicMedia");
                      return (
                        <span
                          key={ci}
                          className={`rounded-md border-[1.5px] border-line px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            isDanger
                              ? "bg-danger-bg text-danger-fg"
                              : "bg-warn-bg text-warn-fg"
                          }`}
                        >
                          {chunk}
                        </span>
                      );
                    })
                  ) : (
                    <span className="rounded-md border-[1.5px] border-line bg-bg-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                      Standard headers
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-muted">
                    {formatBytes(file.audit.before_metadata_bytes ?? 0)}
                  </span>

                  <span className="ml-auto inline-flex items-center gap-1 rounded-full border-[1.5px] border-line bg-ok-bg px-2 py-0.5 font-mono text-[11px] font-semibold text-ok-fg">
                    <Check size={11} strokeWidth={3} />
                    0 bytes metadata
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table (lg+, fits without horizontal scroll) */}
          <div className="hidden lg:block">
            <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1.7fr)_24px_minmax(0,1.1fr)_84px] items-center gap-3 border-b-2 border-line bg-bg-2 px-4 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
              <span>FILE</span>
              <span>BEFORE SCRUB</span>
              <span></span>
              <span>AFTER SCRUB</span>
              <span className="text-right">ACTIONS</span>
            </div>

            <div className="divide-y divide-hair">
              {scrubbedFiles.map((file) => (
                <div
                  key={file.id}
                  className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1.7fr)_24px_minmax(0,1.1fr)_84px] items-center gap-3 px-4 py-3 hover:bg-bg/50"
                >
                  {/* File identity + thumbnail */}
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="relative flex h-11 w-11 shrink-0 overflow-hidden rounded-lg border-2 border-line bg-bg-2">
                      {file.data_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={file.data_url}
                          alt={file.original_name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center font-mono text-xs">IMG</div>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <span
                        className="truncate font-mono text-xs font-semibold"
                        title={file.original_name}
                      >
                        {file.original_name}
                      </span>
                      <span className="font-mono text-[11px] text-muted">
                        {file.audit.output_format.toUpperCase()} · {file.audit.width}×{file.audit.height}
                      </span>
                    </div>
                  </div>

                  {/* Before scrub markers */}
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {file.audit.detected_chunks.length > 0 ? (
                      file.audit.detected_chunks.map((chunk, ci) => {
                        const isDanger = chunk.toLowerCase().includes("c2pa") || chunk.includes("trainedAlgorithmicMedia");
                        return (
                          <span
                            key={ci}
                            className={`rounded-md border-[1.5px] border-line px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              isDanger ? "bg-danger-bg text-danger-fg" : "bg-warn-bg text-warn-fg"
                            }`}
                          >
                            {chunk}
                          </span>
                        );
                      })
                    ) : (
                      <span className="rounded-md border-[1.5px] border-line bg-bg-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                        Standard headers
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-muted">
                      {formatBytes(file.audit.before_metadata_bytes ?? 0)}
                    </span>
                  </div>

                  {/* Arrow */}
                  <ArrowRight size={18} strokeWidth={2.5} className="text-ink" />

                  {/* After scrub */}
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="inline-flex self-start items-center gap-1 rounded-full border-[1.5px] border-line bg-ok-bg px-2 py-1 font-mono text-[11px] font-semibold text-ok-fg whitespace-nowrap">
                      <Check size={12} strokeWidth={3} />
                      0 bytes metadata
                    </span>
                    <span className="truncate text-xs text-muted">Clean sRGB pixel buffer</span>
                  </div>

                  {/* Actions: View audit & Download */}
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedAuditItem(file)}
                      title="View forensics audit"
                      aria-label={`View audit for ${file.original_name}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border-2 border-line bg-card text-ink transition-transform hover:bg-bg-2 active:translate-x-[1px] active:translate-y-[1px]"
                    >
                      <FileSearch size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDownloadSingle(file)}
                      title="Download clean asset"
                      aria-label={`Download ${file.clean_name}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border-2 border-line bg-card text-ink transition-transform hover:bg-bg-2 active:translate-x-[1px] active:translate-y-[1px]"
                    >
                      <Download size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Forensics Audit Modal */}
      {selectedAuditItem && (
        <ForensicsAuditModal
          isOpen={Boolean(selectedAuditItem)}
          onClose={() => setSelectedAuditItem(null)}
          fileName={selectedAuditItem.clean_name}
          itemSubtitle="Sanitized Asset"
          audit={selectedAuditItem.audit}
          sanitizedDataUrl={selectedAuditItem.data_url}
          cleanFileName={selectedAuditItem.clean_name}
        />
      )}
    </main>
  );
}
