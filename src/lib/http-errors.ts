import { NextResponse } from "next/server";
import { AdminAuthError } from "@/lib/admin-auth";
import { formatStorageFullMessage } from "@/lib/storage-format";
import {
  ConflictError,
  DraftValidationError,
  ForbiddenError,
  ImageProviderError,
  InsufficientCreditsError,
  NotFoundError,
  StorageQuotaExceededError,
  UnauthorizedError,
  ValidationError,
} from "@/services/errors";

// Typed errors can cross bundle boundaries (route vs service chunks), so match
// on the literal `name` each class sets as well as `instanceof`. The literal
// matters: `ctor.name` can be mangled by minification.
function is(
  err: unknown,
  ctor: abstract new (...args: never[]) => Error,
  name: string
): err is Error {
  return err instanceof ctor || (err instanceof Error && err.name === name);
}

function json(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status });
}

/**
 * Maps a thrown error to an HTTP response. Only typed errors expose their
 * message; anything else is logged and returned as a generic 500 so raw
 * provider or database text never reaches the browser.
 */
export function toHttpError(err: unknown): NextResponse {
  if (is(err, InsufficientCreditsError, "InsufficientCreditsError")) {
    return json(
      {
        error: "Insufficient credits",
        code: "INSUFFICIENT_CREDITS",
        settingsUrl: "/settings",
      },
      402
    );
  }
  if (is(err, StorageQuotaExceededError, "StorageQuotaExceededError")) {
    // 507, not 413: the client already reads 413 as "file over 4 MB".
    const quota = err as Error & Partial<StorageQuotaExceededError>;
    if (quota.reason === "bucket_ceiling") {
      return json(
        {
          error: "Storage is temporarily full for all workspaces. Please try again later.",
          code: "STORAGE_BUCKET_FULL",
        },
        507
      );
    }
    const usedBytes = Number(quota.usedBytes) || 0;
    const quotaBytes = Number(quota.quotaBytes) || 0;
    return json(
      {
        error: formatStorageFullMessage(usedBytes, quotaBytes),
        code: "STORAGE_FULL",
        trashUrl: "/catalog?status=trashed",
        usedBytes,
        quotaBytes,
      },
      507
    );
  }
  if (is(err, AdminAuthError, "AdminAuthError")) {
    const status = (err as Error & Partial<AdminAuthError>).status ?? 403;
    return json({ error: err.message }, status);
  }
  if (is(err, UnauthorizedError, "UnauthorizedError")) {
    return json({ error: err.message }, 401);
  }
  if (is(err, ForbiddenError, "ForbiddenError")) {
    return json({ error: err.message }, 403);
  }
  if (is(err, NotFoundError, "NotFoundError")) {
    return json({ error: err.message }, 404);
  }
  if (is(err, ConflictError, "ConflictError")) {
    return json({ error: err.message }, 409);
  }
  if (is(err, ValidationError, "ValidationError")) {
    return json({ error: err.message }, 422);
  }
  if (is(err, DraftValidationError, "DraftValidationError")) {
    return json({ error: err.message }, 422);
  }
  if (is(err, ImageProviderError, "ImageProviderError")) {
    const status = (err as Error & Partial<ImageProviderError>).status ?? 502;
    return json({ error: err.message }, status);
  }

  console.error("[api] unhandled error", err);
  return json({ error: "Internal server error" }, 500);
}
