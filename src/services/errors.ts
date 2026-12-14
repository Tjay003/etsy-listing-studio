import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

export class InsufficientCreditsError extends Error {
  constructor() {
    super("Insufficient credits");
    this.name = "InsufficientCreditsError";
  }
}

export class UnauthorizedError extends Error {
  constructor(message = "Authentication required") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

/**
 * An image source the server refuses to read: a non-allowlisted or non-https
 * URL, too many redirects, an oversized or non-image body, or a storage key
 * outside the row's own Workspace. Maps to 422 via `ValidationError`.
 */
export class UnsupportedImageSourceError extends ValidationError {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedImageSourceError";
  }
}

/** Thrown when a result draft has blocking validation issues or warnings (422). */
export class DraftValidationError extends Error {
  constructor(message: string) {
    super(`Result validation failed: ${message}`);
    this.name = "DraftValidationError";
  }
}

/** The request conflicts with the resource's current state (e.g. completing a failed job). */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export class ImageProviderError extends Error {
  readonly status: 429 | 502 | 504;
  constructor(status: 429 | 502 | 504, message: string) {
    super(message);
    this.name = "ImageProviderError";
    this.status = status;
  }
}

export type StorageQuotaReason = "workspace_quota" | "bucket_ceiling";

/**
 * An upload would pass the Workspace's storage quota, or the bucket-wide
 * ceiling. Maps to 507 (`STORAGE_FULL` / `STORAGE_BUCKET_FULL`).
 */
export class StorageQuotaExceededError extends Error {
  readonly usedBytes: number;
  readonly quotaBytes: number;
  readonly reason: StorageQuotaReason;
  constructor(usedBytes: number, quotaBytes: number, reason: StorageQuotaReason) {
    super(reason === "workspace_quota" ? "Workspace storage quota reached" : "Storage bucket ceiling reached");
    this.name = "StorageQuotaExceededError";
    this.usedBytes = usedBytes;
    this.quotaBytes = quotaBytes;
    this.reason = reason;
  }
}

export type Db = SupabaseClient<Database>;
