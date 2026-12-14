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

/** Default Trash link when a STORAGE_FULL response carries none. */
export const TRASH_URL = "/catalog?status=trashed";

/** Reported for files a batch never sent because storage filled up first. */
export const NOT_UPLOADED_MESSAGE = "Not uploaded";

/**
 * The Workspace is at its storage quota (HTTP 507 `code: "STORAGE_FULL"`).
 * The message is the server's, shown as is; `trashUrl` is where to free space.
 */
export class StorageFullError extends Error {
  readonly trashUrl: string | null;

  constructor(message: string, trashUrl: string | null) {
    super(message);
    this.name = "StorageFullError";
    this.trashUrl = trashUrl;
  }
}

/** `instanceof` or the literal name, so it works across bundle boundaries. */
export function isStorageFullError(err: unknown): err is StorageFullError {
  return (
    err instanceof StorageFullError ||
    (err instanceof Error && err.name === "StorageFullError")
  );
}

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
 * A failed file is recorded and does not stop the others, except a
 * `StorageFullError`: then no further file is sent, and every file not yet
 * sent is reported as `Not uploaded`. Results keep the input order.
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
  let storageFull = false;

  function settle(index: number, result: UploadResult<R>) {
    results[index] = result;
    options.onSettled?.(index, result);
  }

  async function worker() {
    while (next < files.length) {
      const index = next++;
      if (storageFull) {
        settle(index, { ok: false, error: new Error(NOT_UPLOADED_MESSAGE) });
        continue;
      }
      let result: UploadResult<R>;
      try {
        result = { ok: true, value: await send(files[index], index) };
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        if (isStorageFullError(error)) storageFull = true;
        result = { ok: false, error };
      }
      settle(index, result);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, files.length) }, worker)
  );
  return results;
}

/**
 * Reads a JSON body, turning error responses (including non-JSON ones such as
 * Vercel's plain-text 413) into an Error with a readable message. A
 * `STORAGE_FULL` response becomes a `StorageFullError`.
 */
export async function readJsonOrThrow<T = unknown>(
  res: Response,
  fallbackMessage: string
): Promise<T> {
  const text = await res.text();

  if (!res.ok) {
    throw errorFromResponseText(res.status, text, fallbackMessage);
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${fallbackMessage}: unexpected response from server`);
  }
}

/** Error for a failed response: `StorageFullError` for STORAGE_FULL, else a plain Error. */
export async function errorFromResponse(
  res: Response,
  fallbackMessage: string
): Promise<Error> {
  const text = await res.text().catch(() => "");
  return errorFromResponseText(res.status, text, fallbackMessage);
}

/** Message for a failed non-JSON-bodied response (e.g. a binary endpoint). */
export async function errorMessageOf(
  res: Response,
  fallbackMessage: string
): Promise<string> {
  return (await errorFromResponse(res, fallbackMessage)).message;
}

function errorFromResponseText(
  status: number,
  text: string,
  fallbackMessage: string
): Error {
  if (status === 413) return new Error(OVERSIZE_UPLOAD_MESSAGE);
  const body = parseErrorBody(text);
  const message = body.error ?? `${fallbackMessage} (HTTP ${status})`;
  if (body.code === "STORAGE_FULL") {
    return new StorageFullError(message, body.trashUrl ?? TRASH_URL);
  }
  return new Error(message);
}

function parseErrorBody(text: string): {
  error?: string;
  code?: string;
  trashUrl?: string;
} {
  try {
    const parsed = JSON.parse(text) as {
      error?: unknown;
      code?: unknown;
      trashUrl?: unknown;
    };
    const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    return {
      error: str(parsed?.error),
      code: str(parsed?.code),
      trashUrl: str(parsed?.trashUrl),
    };
  } catch {
    return {};
  }
}
