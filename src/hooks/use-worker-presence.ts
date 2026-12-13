"use client";

import { useEffect, useRef, useState } from "react";
import type { WorkerPresence } from "@/lib/worker-presence";

const MIN_REFRESH_MS = 4_000;

/**
 * Reads worker presence for the workspace. It has no timer of its own: it
 * refreshes when `pollKey` changes, so callers pass their job-poll result
 * while jobs are queued and a constant otherwise.
 */
export function useWorkerPresence(
  workspaceId: string,
  enabled: boolean,
  pollKey: unknown
): WorkerPresence | null {
  const [presence, setPresence] = useState<WorkerPresence | null>(null);
  const lastFetchRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const now = Date.now();
    if (now - lastFetchRef.current < MIN_REFRESH_MS) return;
    lastFetchRef.current = now;

    void (async () => {
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/worker-presence`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { presence?: WorkerPresence };
        if (mountedRef.current && data.presence) setPresence(data.presence);
      } catch {
        // Presence is a hint; keep the last known value on network errors.
      }
    })();
  }, [workspaceId, enabled, pollKey]);

  return enabled ? presence : null;
}
