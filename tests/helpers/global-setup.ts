import { localSupabaseEnv } from "./supabase-env";

/**
 * Runs once per test run. Asking `supabase status` takes about 2 s, so do it here and hand the
 * answer to every test file through the environment. setup.ts still checks, per file, that the
 * URL is local.
 */
export default function resolveLocalSupabaseOnce() {
  const env = localSupabaseEnv();
  process.env.SUPABASE_URL ??= env.url;
  process.env.SUPABASE_ANON_KEY ??= env.anon;
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= env.service;
}
