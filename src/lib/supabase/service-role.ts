import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/** Server-only Supabase client with the service_role key (bypasses RLS). */
export function createServiceRoleClient(): SupabaseClient<Database> {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Supabase service_role configuration missing");
  }
  return createClient<Database>(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    // Next.js caches GET fetches in route handlers by default, which served stale
    // storage counters to the maintenance job. Admin reads must always be current.
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  });
}
