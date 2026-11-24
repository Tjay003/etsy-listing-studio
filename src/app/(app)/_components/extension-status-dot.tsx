"use client";

import { useState } from "react";
import { Puzzle } from "lucide-react";
import { useExtensionStatus } from "@/hooks/use-extension-status";
import ExtensionSetupModal from "./extension-setup-modal";

export default function ExtensionStatusDot() {
  const { isConnected, version } = useExtensionStatus();
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <>
      {!isConnected ? (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 sm:gap-2 h-8 sm:h-9 px-2 sm:px-3 rounded-control border-2 border-line bg-card font-mono text-[11px] sm:text-xs font-semibold text-ink shadow-hard-xs hover:bg-bg-2 whitespace-nowrap shrink-0 cursor-pointer"
          title="Chrome Extension not detected — click to set up"
          aria-label="Chrome Extension not detected — click to set up"
          data-testid="extension-status"
        >
          <span className="inline-flex rounded-full h-2 w-2 bg-[#D97706] shrink-0" />
          <Puzzle size={13} className="sm:hidden shrink-0 text-muted" aria-hidden />
          <span className="hidden sm:inline font-display text-xs font-bold text-ink">
            Setup extension
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 sm:gap-2 h-8 sm:h-9 px-2 sm:px-3 rounded-control border-2 border-line bg-card font-mono text-[11px] sm:text-xs font-semibold text-ink shadow-hard-xs hover:bg-bg-2 whitespace-nowrap shrink-0 cursor-pointer"
          title="Manifest V3 Chrome Extension connected for bulk harvest & in-page 1-click pill"
          data-testid="extension-status"
        >
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 bg-[#22A05A]" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-[#22A05A]" />
          </span>
          <span className="font-display text-[11px] sm:text-xs font-bold text-ink">
            Extension ready
          </span>
        </button>
      )}

      <ExtensionSetupModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        isConnected={isConnected}
        version={version}
      />
    </>
  );
}
