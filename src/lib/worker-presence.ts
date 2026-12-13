// Worker presence for cli_queue mode. Token workers write
// workspace_worker_tokens.last_used_at on every call and poll every 5 s, so a
// live token used in the last 30 s means a worker is online. The direct-DB
// worker never touches tokens, so "not_seen" must not be read as "offline".

export const WORKER_ONLINE_WINDOW_MS = 30_000;
export const QUEUED_NUDGE_AFTER_MS = 60_000;

export type WorkerPresenceState = "online" | "not_seen";

export interface WorkerPresence {
  state: WorkerPresenceState;
  lastSeenAt: string | null;
}

export interface WorkerTokenUsage {
  last_used_at: string | null;
  revoked_at: string | null;
}

export function resolveWorkerPresence(
  tokens: WorkerTokenUsage[],
  now: number = Date.now()
): WorkerPresence {
  let lastSeen: number | null = null;
  for (const token of tokens) {
    if (token.revoked_at || !token.last_used_at) continue;
    const usedAt = Date.parse(token.last_used_at);
    if (Number.isNaN(usedAt)) continue;
    if (lastSeen === null || usedAt > lastSeen) lastSeen = usedAt;
  }

  if (lastSeen === null) return { state: "not_seen", lastSeenAt: null };
  return {
    state: now - lastSeen <= WORKER_ONLINE_WINDOW_MS ? "online" : "not_seen",
    lastSeenAt: new Date(lastSeen).toISOString(),
  };
}

/** True when a job has sat in `queued` for 60 s and no token worker is seen. */
export function isQueuedWithoutWorker(
  job: { status: string; created_at: string },
  presence: WorkerPresence | null,
  now: number = Date.now()
): boolean {
  if (!presence || presence.state !== "not_seen") return false;
  if (job.status !== "queued") return false;
  const createdAt = Date.parse(job.created_at);
  if (Number.isNaN(createdAt)) return false;
  return now - createdAt >= QUEUED_NUDGE_AFTER_MS;
}
