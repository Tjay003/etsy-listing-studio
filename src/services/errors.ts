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

export class TrialQuotaExceededError extends Error {
  readonly code = "TRIAL_QUOTA_EXCEEDED";
  readonly used: number;
  readonly limit: number;

  constructor(used = 10, limit = 10) {
    super(
      "Free 10-listing cloud trial reached. Connect your local Claude or Antigravity worker in Settings to continue at $0."
    );
    this.name = "TrialQuotaExceededError";
    this.used = used;
    this.limit = limit;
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

export type Db = SupabaseClient<Database>;
