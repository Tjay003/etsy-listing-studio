import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { WorkerPresence } from "@/lib/worker-presence";

export const SETTINGS_WORKER_HREF = "/settings#worker-tokens";

export function WorkerPresenceBadge({ presence }: { presence: WorkerPresence | null }) {
  if (!presence) return null;
  const online = presence.state === "online";
  return (
    <span
      data-testid="worker-presence-badge"
      title={
        online
          ? "A token worker checked in within the last 30 seconds."
          : "No token worker has checked in recently. A local DB worker cannot be seen here."
      }
      className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border-chip border-line font-mono text-[11px] font-bold whitespace-nowrap ${
        online ? "bg-ok-bg text-ok-fg" : "bg-warn-bg text-warn-fg"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${online ? "bg-ok-fg" : "bg-warn-fg"}`}
      />
      {online ? "Worker online" : "No worker seen"}
    </span>
  );
}

export function WorkerNudge() {
  return (
    <div
      role="status"
      data-testid="worker-nudge"
      className="flex items-start gap-2 rounded-control border-2 border-line bg-warn-bg p-3 text-xs text-warn-fg"
    >
      <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p>
        No worker has picked this up. Start one with <code>pnpm jobs:worker</code> or{" "}
        <Link href={SETTINGS_WORKER_HREF} className="font-bold underline">
          download it in Settings
        </Link>
        . If a local DB worker is running, it will still pick this up.
      </p>
    </div>
  );
}
