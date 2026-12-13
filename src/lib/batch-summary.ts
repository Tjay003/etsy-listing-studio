export interface BatchSummary {
  tone: "ok" | "info" | "error";
  title: string;
  detail?: string;
  succeeded: number;
  failed: number;
}

const GENERIC_REASON = "Request failed";

/**
 * Throws with the API's `{ error }` message when a batch request was not ok,
 * so the pool records a readable reason for it.
 */
export async function ensureOk(res: Response): Promise<Response> {
  if (res.ok) return res;
  let message = "";
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body?.error === "string") message = body.error;
  } catch {
    // not JSON: fall back to the status below
  }
  throw new Error(message || `${GENERIC_REASON} (HTTP ${res.status})`);
}

/**
 * Toast text for a batch of settled requests: ok when all succeeded, info with
 * grouped reasons when some failed, error when all failed.
 */
export function summarizeBatch(
  results: readonly PromiseSettledResult<unknown>[],
  titles: { ok: (succeeded: number) => string; failed: string }
): BatchSummary {
  const counts = new Map<string, number>();
  for (const r of results) {
    if (r.status === "fulfilled") continue;
    const reason =
      r.reason instanceof Error && r.reason.message ? r.reason.message : GENERIC_REASON;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }

  const failed = [...counts.values()].reduce((a, b) => a + b, 0);
  const succeeded = results.length - failed;
  if (failed === 0) {
    return { tone: "ok", title: titles.ok(succeeded), succeeded, failed };
  }

  // Most common reason first; ties keep first-seen order (sort is stable).
  const groups = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => `${reason} (${n})`);

  if (succeeded === 0) {
    return {
      tone: "error",
      title: titles.failed,
      detail: `${failed} failed: ${groups[0]}`,
      succeeded,
      failed,
    };
  }
  return {
    tone: "info",
    title: `${succeeded} queued, ${failed} failed`,
    detail: groups.join(", "),
    succeeded,
    failed,
  };
}
