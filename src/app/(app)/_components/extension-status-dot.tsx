"use client";

import { useEffect, useState } from "react";

export default function ExtensionStatusDot() {
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    if (document.documentElement.getAttribute("data-etsy-extension-connected") === "true") {
      setIsConnected(true);
    }

    const handler = (event: MessageEvent) => {
      if (event.data?.type === "ETSY_EXTENSION_PONG") {
        setIsConnected(true);
      }
    };
    window.addEventListener("message", handler);
    window.postMessage({ type: "ETSY_EXTENSION_PING" }, "*");
    return () => window.removeEventListener("message", handler);
  }, []);

  if (!isConnected) {
    return (
      <div
        className="hidden sm:inline-flex items-center justify-center h-9 w-9 rounded-control border border-hair bg-bg-2 shrink-0"
        title="Chrome Extension not detected"
        aria-label="Chrome Extension not detected"
        data-testid="extension-status"
      >
        <span className="inline-flex rounded-full h-2 w-2 bg-muted" />
      </div>
    );
  }

  return (
    <div
      className="hidden sm:inline-flex items-center gap-2 h-9 px-3 rounded-control border-2 border-line bg-card font-mono text-xs font-semibold text-ink shadow-hard-xs whitespace-nowrap shrink-0"
      title="Manifest V3 Chrome Extension connected for bulk harvest & in-page 1-click pill"
      data-testid="extension-status"
    >
      <span className="relative flex h-2 w-2">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 bg-[#22A05A]" />
        <span className="relative inline-flex rounded-full h-2 w-2 bg-[#22A05A]" />
      </span>
      <span className="font-display text-xs font-bold text-ink">
        Extension ready
      </span>
    </div>
  );
}
