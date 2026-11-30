/**
 * Provider calls (OpenAI, Gemini) must finish before the route's
 * `maxDuration` (300 s), so our own code fails the job and releases the
 * credit reservation instead of the platform killing the request mid-way.
 * 240 s leaves a minute for scrubbing, uploads, saving and settlement.
 */
export const PROVIDER_TIMEOUT_MS = 240_000;

/** Overridable with PROVIDER_TIMEOUT_MS (tests use a few ms). */
function timeoutMs(): number {
  const fromEnv = Number(process.env.PROVIDER_TIMEOUT_MS);
  return Number.isInteger(fromEnv) && fromEnv > 0 ? fromEnv : PROVIDER_TIMEOUT_MS;
}

/**
 * One deadline for a whole provider phase. Share it across retries, fallbacks
 * and per-image loops so the phase as a whole stays under the route limit.
 */
export function providerDeadline(): AbortSignal {
  return AbortSignal.timeout(timeoutMs());
}

export function isProviderTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

/** Rewrites a timeout into a readable message; other errors pass through. */
export function describeProviderError(err: unknown, provider: string): unknown {
  if (isProviderTimeout(err)) {
    return new Error(`${provider} request timed out after ${Math.round(timeoutMs() / 1000)} s`);
  }
  return err;
}
