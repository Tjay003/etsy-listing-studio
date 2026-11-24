"use client";

import { useCallback, useEffect, useState } from "react";

export interface ExtensionPongPayload {
  connected: true;
  version: string | null;
}

/**
 * Parses a window message payload to detect an ETSY_EXTENSION_PONG response.
 */
export function parseExtensionPong(data: unknown): ExtensionPongPayload | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  if (obj.type !== "ETSY_EXTENSION_PONG") return null;
  return {
    connected: true,
    version: typeof obj.version === "string" ? obj.version : null,
  };
}

/**
 * Tracks whether the Manifest V3 Chrome Extension content bridge is active on this tab.
 */
export function useExtensionStatus() {
  const [isConnected, setIsConnected] = useState(false);
  const [version, setVersion] = useState<string | null>(null);

  const recheck = useCallback(() => {
    if (typeof document !== "undefined") {
      if (
        document.documentElement.getAttribute("data-etsy-extension-connected") ===
        "true"
      ) {
        setIsConnected(true);
      }
    }
    if (typeof window !== "undefined") {
      window.postMessage({ type: "ETSY_EXTENSION_PING" }, "*");
    }
  }, []);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.source !== window && event.source != null) return;
      const pong = parseExtensionPong(event.data);
      if (pong) {
        setIsConnected(true);
        if (pong.version) {
          setVersion(pong.version);
        }
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        recheck();
      }
    };

    window.addEventListener("message", handler);
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", handleVisibility);

    recheck();

    return () => {
      window.removeEventListener("message", handler);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [recheck]);

  return { isConnected, version, recheck };
}
