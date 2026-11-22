import type { SupabaseClient } from "@supabase/supabase-js";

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

export type Db = SupabaseClient;
