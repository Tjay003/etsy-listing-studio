"use client";

import { useEffect } from "react";

/**
 * While `active`, the browser asks before a reload, tab close, or typed URL.
 * Cloud Auto-Build and Generate All run in this tab, so leaving stops them.
 */
export function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [active]);
}
