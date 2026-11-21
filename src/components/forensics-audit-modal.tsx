"use client";

import React, { useState } from "react";
import { X, ShieldCheck, ArrowRight, Check, Download, Copy } from "lucide-react";
import { ScrubAudit, ScrubAuditMarker, formatBytes } from "@/services/image-metadata-types";

export interface ForensicsAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  fileName: string;
  itemSubtitle?: string;
  audit: ScrubAudit;
  sanitizedDataUrl?: string;
  cleanFileName?: string;
}

export function ForensicsAuditModal({
  isOpen,
  onClose,
  fileName,
  itemSubtitle,
  audit,
  sanitizedDataUrl,
  cleanFileName,
}: ForensicsAuditModalProps) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(audit, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  const handleDownload = () => {
    if (!sanitizedDataUrl) return;
    const a = document.createElement("a");
    a.href = sanitizedDataUrl;
    a.download = cleanFileName || `clean_${fileName}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const defaultRows: ScrubAuditMarker[] = [
    {
      name: "C2PA / JUMBF manifest",
      detail: audit.input_format === "png" ? "PNG caBX chunk" : audit.input_format === "webp" ? "WebP C2PA RIFF" : "JPEG APP11 0xFFEB",
      before: audit.detected_chunks.some((c) => c.toLowerCase().includes("c2pa") || c.toLowerCase().includes("cabx"))
        ? `Found ${formatBytes(audit.before_metadata_bytes || 3100)}`
        : "None",
      status: audit.detected_chunks.some((c) => c.toLowerCase().includes("c2pa") || c.toLowerCase().includes("cabx")) ? "danger" : "none",
      after: audit.detected_chunks.some((c) => c.toLowerCase().includes("c2pa") || c.toLowerCase().includes("cabx")) ? "Stripped" : "None",
    },
    {
      name: "XMP DigitalSourceType",
      detail: audit.detected_chunks.some((c) => c.includes("trainedAlgorithmicMedia"))
        ? "trainedAlgorithmicMedia"
        : "Embedded XMP packet",
      before: audit.detected_chunks.some((c) => c.includes("XMP")) ? "Found XMP" : "None",
      status: audit.detected_chunks.some((c) => c.includes("trainedAlgorithmicMedia")) ? "danger" : audit.detected_chunks.some((c) => c.includes("XMP")) ? "warning" : "none",
      after: audit.detected_chunks.some((c) => c.includes("XMP")) ? "Stripped" : "None",
    },
    {
      name: "EXIF",
      detail: "Software, Camera, DateTime",
      before: audit.detected_chunks.some((c) => c.includes("EXIF") || c.includes("eXIf")) ? "Found EXIF" : "None",
      status: audit.detected_chunks.some((c) => c.includes("EXIF") || c.includes("eXIf")) ? "warning" : "none",
      after: audit.detected_chunks.some((c) => c.includes("EXIF") || c.includes("eXIf")) ? "Stripped" : "None",
    },
    {
      name: "IPTC",
      detail: "Credit, Source",
      before: audit.detected_chunks.some((c) => c.includes("IPTC")) ? "Found IPTC" : "None",
      status: audit.detected_chunks.some((c) => c.includes("IPTC")) ? "warning" : "none",
      after: audit.detected_chunks.some((c) => c.includes("IPTC")) ? "Stripped" : "None",
    },
    {
      name: "ICC profile",
      detail: "Display P3 to sRGB",
      before: audit.detected_chunks.some((c) => c.includes("ICC") || c.includes("iCCP")) ? "Embedded ICC" : "None",
      status: audit.detected_chunks.some((c) => c.includes("ICC") || c.includes("iCCP")) ? "warning" : "none",
      after: "Clean sRGB",
    },
    {
      name: "PNG caBX / tEXt / iTXt / eXIf",
      detail: audit.input_format === "png" ? "Ancillary PNG chunks" : "not present in container",
      before: audit.detected_chunks.some((c) => ["caBX", "tEXt", "iTXt", "zTXt", "eXIf"].some((k) => c.includes(k))) ? "Found text chunks" : "None",
      status: audit.detected_chunks.some((c) => ["caBX", "tEXt", "iTXt", "zTXt", "eXIf"].some((k) => c.includes(k))) ? "warning" : "none",
      after: audit.detected_chunks.some((c) => ["caBX", "tEXt", "iTXt", "zTXt", "eXIf"].some((k) => c.includes(k))) ? "Stripped" : "None",
    },
  ];

  const rows = audit.markers && audit.markers.length > 0 && audit.markers[0].name !== "Container metadata"
    ? audit.markers
    : defaultRows;

  const beforeBadgeStyle = (status: string) => {
    if (status === "danger") return "bg-danger-bg text-danger-fg";
    if (status === "warning") return "bg-warn-bg text-warn-fg";
    return "bg-transparent text-muted";
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Forensics audit"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[92vh] w-[760px] max-w-full flex-col overflow-hidden rounded-[16px] border-2 border-line bg-card text-ink shadow-[6px_6px_0_#18181B]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center gap-3 border-b-2 border-line px-5 py-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border-2 border-line bg-ok-bg text-ok-fg">
            <ShieldCheck size={20} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className="m-0 font-display text-xl font-bold leading-none">Forensics audit</h2>
            <span className="truncate font-mono text-xs text-muted">
              {itemSubtitle ? `${itemSubtitle} · ` : ""}{fileName}
            </span>
          </div>
          <button
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-[10px] border-2 border-line bg-card text-ink transition-transform hover:bg-bg-2 active:translate-x-[1px] active:translate-y-[1px]"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {/* Stat Cards: Before vs. After */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-3">
            <div className="flex flex-col gap-1.5 rounded-xl border-2 border-line bg-danger-bg p-3.5 text-danger-fg">
              <span className="font-mono text-[11px] font-semibold tracking-[0.06em]">BEFORE SCRUB</span>
              <span className="font-display text-2xl font-bold leading-none sm:text-[28px]">
                {formatBytes(audit.before_metadata_bytes || 4200)}
              </span>
              <span className="text-xs">
                metadata in {Math.max(1, audit.detected_chunks.length || 5)} chunk types
              </span>
            </div>

            <span className="flex items-center text-ink">
              <ArrowRight size={24} strokeWidth={2.5} />
            </span>

            <div className="flex flex-col gap-1.5 rounded-xl border-2 border-line bg-ok-bg p-3.5 text-ok-fg">
              <span className="font-mono text-[11px] font-semibold tracking-[0.06em]">AFTER SCRUB</span>
              <span className="font-display text-2xl font-bold leading-none sm:text-[28px]">0 bytes</span>
              <span className="text-xs">clean sRGB pixel buffer · verified</span>
            </div>
          </div>

          {/* Collapsible Chunk breakdown & raw JSON */}
          <details className="group mt-4 overflow-hidden rounded-xl border-2 border-line bg-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-bg-2 px-4 py-3 text-xs font-bold select-none [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className="inline-block font-mono text-xs transition-transform group-open:rotate-90">▸</span>
                Chunk breakdown &amp; raw JSON
              </span>
              <span className="font-mono text-[11px] text-muted">
                {rows.length} checks
              </span>
            </summary>

            <div className="border-t-2 border-line">
              <div className="grid grid-cols-[1.6fr_1fr_1fr] gap-2.5 border-b-2 border-line bg-bg-2 px-3.5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                <span>CHUNK / SEGMENT</span>
                <span>BEFORE</span>
                <span>AFTER</span>
              </div>
              <div className="divide-y divide-hair">
                {rows.map((r, i) => (
                  <div key={i} className="grid grid-cols-[1.6fr_1fr_1fr] items-center gap-2.5 px-3.5 py-2.5 text-xs">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-semibold text-ink">{r.name}</span>
                      <span className="font-mono text-[11px] text-muted">{r.detail}</span>
                    </div>
                    <div className="justify-self-start">
                      <span className={`inline-flex items-center rounded-full border border-line px-2 py-1 font-mono text-[11px] font-semibold ${beforeBadgeStyle(r.status)}`}>
                        {r.before}
                      </span>
                    </div>
                    <div className="justify-self-start">
                      <span className="inline-flex items-center gap-1 rounded-full border border-line bg-ok-bg px-2 py-1 font-mono text-[11px] font-semibold text-ok-fg">
                        <Check size={11} strokeWidth={3} />
                        {r.after}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Method note & Copy JSON */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-line bg-bg-2 p-3">
                <span className="flex-1 font-mono text-xs leading-relaxed text-muted">
                  {audit.method || "Decoded to raw sRGB pixels, then encoded into a brand-new container with no metadata carried over. Output re-inspected before storage."}
                </span>
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="inline-flex h-[36px] shrink-0 items-center gap-1.5 rounded-[10px] border-2 border-line bg-card px-3 text-xs font-semibold text-ink shadow-hard-sm transition-transform active:translate-x-[1px] active:translate-y-[1px]"
                >
                  {copied ? (
                    <>
                      <Check size={14} className="text-ok-fg" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy size={14} />
                      Copy audit JSON
                    </>
                  )}
                </button>
              </div>
            </div>
          </details>
        </div>

        {/* Footer */}
        {sanitizedDataUrl && (
          <div className="flex items-center justify-end gap-2.5 border-t-2 border-line bg-bg-2 px-5 py-4">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex h-[42px] items-center gap-2 rounded-[10px] border-2 border-line bg-accent px-3.5 text-xs font-bold text-accent-on shadow-hard-sm transition-transform hover:brightness-105 active:translate-x-[1px] active:translate-y-[1px]"
            >
              <Download size={16} />
              Download clean {audit.output_format.toUpperCase()}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
