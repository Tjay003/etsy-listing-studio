/**
 * In-memory sliding-window rate limiter. State lives in the function instance,
 * so on Vercel each instance keeps its own window and a cold start resets it.
 * Good enough to stop casual abuse; use a shared store for a hard limit.
 */
export function createRateLimiter({
  limit,
  windowMs,
}: {
  limit: number;
  windowMs: number;
}) {
  const hits = new Map<string, number[]>();

  return {
    /** Records one hit for `key`; returns false when the key is over the limit. */
    take(key: string, now = Date.now()): boolean {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
  };
}
