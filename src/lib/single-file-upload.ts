/**
 * Client helpers for sending files one per request. Vercel Functions cap
 * request and response bodies at 4.5 MB, so every upload flow sends a single
 * file per request and rejects anything over 4 MB before it leaves the browser.
 */

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export const OVERSIZE_UPLOAD_MESSAGE =
  "This file is over 4 MB. Resize it or use a smaller export.";

/** For the rare request that must carry several files (inspiration images). */
export const TOTAL_OVERSIZE_UPLOAD_MESSAGE =
  "These images add up to more than 4 MB. Pick fewer or smaller images.";

export function findOversizedFile<T extends { size: number }>(
  files: readonly T[]
): T | undefined {
  return files.find((file) => file.size > MAX_UPLOAD_BYTES);
}

export type UploadResult<R> =
  | { ok: true; value: R }
  | { ok: false; error: Error };

/**
 * Runs `send` once per file with at most `concurrency` requests in flight.
 * A failed file is recorded and does not stop the others. Results keep the
 * input order.
 */
export async function uploadFilesOneByOne<F, R>(
  files: readonly F[],
  send: (file: F, index: number) => Promise<R>,
  options: {
    concurrency?: number;
    onSettled?: (index: number, result: UploadResult<R>) => void;
  } = {}
): Promise<UploadResult<R>[]> {
  const results: UploadResult<R>[] = new Array(files.length);
  const concurrency = Math.max(1, options.concurrency ?? 1);
  let next = 0;

  async function worker() {
    while (next < files.length) {
      const index = next++;
      let result: UploadResult<R>;
      try {
        result = { ok: true, value: await send(files[index], index) };
      } catch (err) {
        result = {
          ok: false,
          error: err instanceof Error ? err : new Error(String(err)),
        };
      }
      results[index] = result;
      options.onSettled?.(index, result);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, files.length) }, worker)
  );
  return results;
}

/**
 * Reads a JSON body, turning error responses (including non-JSON ones such as
 * Vercel's plain-text 413) into an Error with a readable message.
 */
export async function readJsonOrThrow<T = unknown>(
  res: Response,
  fallbackMessage: string
): Promise<T> {
  const text = await res.text();

  if (!res.ok) {
    if (res.status === 413) throw new Error(OVERSIZE_UPLOAD_MESSAGE);
    throw new Error(
      errorFieldOf(text) ?? `${fallbackMessage} (HTTP ${res.status})`
    );
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${fallbackMessage}: unexpected response from server`);
  }
}

/** Message for a failed non-JSON-bodied response (e.g. a binary endpoint). */
export async function errorMessageOf(
  res: Response,
  fallbackMessage: string
): Promise<string> {
  if (res.status === 413) return OVERSIZE_UPLOAD_MESSAGE;
  const text = await res.text().catch(() => "");
  return errorFieldOf(text) ?? `${fallbackMessage} (HTTP ${res.status})`;
}

function errorFieldOf(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as { error?: unknown };
    return typeof parsed?.error === "string" && parsed.error
      ? parsed.error
      : undefined;
  } catch {
    return undefined;
  }
}
