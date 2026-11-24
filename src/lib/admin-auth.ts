import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const DEFAULT_MONTHLY_API_BUDGET_USD = 10;

export function getPlatformAdminEmails(): string[] {
  const raw = process.env.PLATFORM_ADMIN_EMAILS ?? "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isPlatformAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return getPlatformAdminEmails().includes(normalized);
}

export function getMonthlyApiBudgetUsd(): number {
  const raw = Number(process.env.MONTHLY_API_BUDGET_USD);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MONTHLY_API_BUDGET_USD;
}

export function createServiceRoleClient(): SupabaseClient {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Supabase service_role configuration missing");
  }
  return createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export class AdminAuthError extends Error {
  readonly status: 401 | 403;

  constructor(status: 401 | 403, message: string) {
    super(message);
    this.name = "AdminAuthError";
    this.status = status;
  }
}

export interface PlatformAdminContext {
  userId: string;
  email: string;
  serviceDb: SupabaseClient;
}

/**
 * Authenticates the current Supabase session user and verifies their email
 * is listed in PLATFORM_ADMIN_EMAILS. Throws AdminAuthError (401 or 403) otherwise.
 */
export async function requirePlatformAdmin(): Promise<PlatformAdminContext> {
  const supabase = createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new AdminAuthError(401, "Authentication required");
  }

  const email = user.email?.trim() || "";
  if (!isPlatformAdminEmail(email)) {
    throw new AdminAuthError(403, "Platform admin access required");
  }

  return {
    userId: user.id,
    email,
    serviceDb: createServiceRoleClient(),
  };
}
