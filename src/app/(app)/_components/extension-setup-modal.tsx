"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  Download,
  FolderArchive,
  Puzzle,
  RefreshCw,
  X,
} from "lucide-react";

interface ExtensionSetupModalProps {
  open: boolean;
  onClose: () => void;
  isConnected: boolean;
  version: string | null;
}

export default function ExtensionSetupModal({
  open,
  onClose,
  isConnected,
  version,
}: ExtensionSetupModalProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleCopyExtensionsUrl() {
    try {
      await navigator.clipboard.writeText("chrome://extensions");
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="extension-setup-title"
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-card border-2 border-line bg-card p-5 sm:p-6 shadow-hard-md"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {isConnected ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-line bg-bg-2 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink">
                  <span className="h-2 w-2 rounded-full bg-[#22A05A]" />
                  <span>
                    Extension ready{version ? ` · v${version}` : ""}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-line bg-bg-2 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink">
                  <span className="h-2 w-2 rounded-full bg-[#D97706]" />
                  <span>Not detected</span>
                </span>
              )}
              <span className="font-mono text-[11px] text-muted">
                Manifest V3
              </span>
            </div>
            <h2
              id="extension-setup-title"
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink"
            >
              Set up the Browser Extension
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-muted">
              Unlock 1-click AliExpress product ingest and the Bulk Harvest
              Queue directly from your browser.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close extension setup modal"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control border-2 border-line bg-card text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Download Card */}
        <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-control border-2 border-line bg-bg-2 p-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-control border-2 border-line bg-accent text-accent-on shadow-hard-xs">
              <FolderArchive size={18} />
            </span>
            <div>
              <p className="font-display text-sm font-bold text-ink">
                Etsy Listing Studio Extension
              </p>
              <p className="text-xs text-muted">
                Works on Chrome, Edge, Brave, Arc &amp; Opera (Manifest V3)
              </p>
            </div>
          </div>
          <a
            href="/api/extension/download"
            download
            className="btn-primary shrink-0 whitespace-nowrap"
          >
            <Download size={16} />
            <span>Download Extension (.zip)</span>
          </a>
        </div>

        {/* 4-Step Sideload Checklist */}
        <ol className="mt-5 flex flex-col gap-3">
          <li className="flex items-start gap-3 rounded-control border border-hair bg-card p-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-line bg-accent font-mono text-xs font-bold text-accent-on">
              1
            </span>
            <div className="min-w-0 text-xs sm:text-sm">
              <p className="font-bold text-ink">Unzip the downloaded file</p>
              <p className="mt-0.5 text-xs text-muted">
                Extract the archive to a permanent folder on your computer (do
                not delete the folder after loading it).
              </p>
            </div>
          </li>

          <li className="flex items-start gap-3 rounded-control border border-hair bg-card p-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-line bg-accent font-mono text-xs font-bold text-accent-on">
              2
            </span>
            <div className="min-w-0 flex-1 text-xs sm:text-sm">
              <p className="font-bold text-ink">
                Open your browser&apos;s Extensions page
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Browsers block direct links to internal settings. Copy and paste
                this into your address bar:
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="rounded-control border border-line bg-bg-2 px-2.5 py-1 font-mono text-xs font-semibold text-ink">
                  chrome://extensions
                </code>
                <button
                  type="button"
                  onClick={handleCopyExtensionsUrl}
                  className="inline-flex h-7 items-center gap-1.5 rounded-control border-2 border-line bg-card px-2.5 font-mono text-[11px] font-bold text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer"
                >
                  {copiedUrl ? (
                    <>
                      <Check size={12} className="text-[#22A05A]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-muted">
                Edge: edge://extensions · Brave: brave://extensions
              </p>
            </div>
          </li>

          <li className="flex items-start gap-3 rounded-control border border-hair bg-card p-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-line bg-accent font-mono text-xs font-bold text-accent-on">
              3
            </span>
            <div className="min-w-0 text-xs sm:text-sm">
              <p className="font-bold text-ink">
                Enable Developer mode &amp; Load unpacked
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Toggle <strong>Developer mode</strong> in the top-right corner,
                click <strong>Load unpacked</strong>, and select the extracted
                folder containing <code className="font-mono">manifest.json</code>
                .
              </p>
            </div>
          </li>

          <li className="flex items-start gap-3 rounded-control border border-hair bg-card p-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-line bg-accent font-mono text-xs font-bold text-accent-on">
              4
            </span>
            <div className="min-w-0 text-xs sm:text-sm">
              <p className="font-bold text-ink">Reload this tab to connect</p>
              <p className="mt-0.5 text-xs text-muted">
                Chrome only injects newly loaded extensions into already-open
                tabs after a page reload.
              </p>
            </div>
          </li>
        </ol>

        {/* Troubleshooting */}
        <details className="mt-4 rounded-control border border-hair bg-bg-2 px-3.5 py-2.5 text-xs">
          <summary className="cursor-pointer font-semibold text-ink">
            Troubleshooting tips
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5 text-muted list-disc pl-4">
            <li>
              <strong>&ldquo;Manifest file is missing or unreadable&rdquo;:</strong>{" "}
              Make sure you unzipped the file first and selected the folder that
              directly contains <code className="font-mono">manifest.json</code>.
            </li>
            <li>
              <strong>Still not detected after loading?</strong> Confirm the
              extension toggle is enabled on{" "}
              <code className="font-mono">chrome://extensions</code>, then click{" "}
              <strong>Reload &amp; Verify</strong> below.
            </li>
            <li>
              <strong>New in v2.1.0:</strong> the extension only connects to
              this Studio&rsquo;s own address (and, for local development,{" "}
              <code className="font-mono">localhost:3000</code>). If you have an
              older version installed, download it again and reload it on{" "}
              <code className="font-mono">chrome://extensions</code>.
            </li>
          </ul>
        </details>

        {/* Footer Actions */}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t border-hair pt-4">
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary"
          >
            Close
          </button>
          {isConnected ? (
            <Link
              href="/harvest"
              onClick={onClose}
              className="btn-primary"
            >
              <Puzzle size={16} />
              <span>Go to Bulk Harvest</span>
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-dark"
            >
              <RefreshCw size={15} />
              <span>Reload &amp; Verify</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
