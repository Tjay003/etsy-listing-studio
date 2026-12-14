import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { localSupabaseEnv } from "./supabase-env";

const env = localSupabaseEnv();

/**
 * The local Supabase stack can stall, for example when the computer is short of memory. Without a limit
 * the test hangs until vitest's 30 s timeout, which looks like a lock or race. The database ends a stuck
 * query itself after 8 s, so no answer in 10 s means the stack stalled. The warning is needed because
 * supabase-js retries reads on its own and would hide the error.
 */
const ANSWER_LIMIT_MS = 10_000;
const fetchWithLimit: typeof fetch = async (input, init) => {
  const limit = AbortSignal.timeout(ANSWER_LIMIT_MS);
  try {
    return await fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
  } catch (e) {
    if (!limit.aborted) throw e;
    const url = input instanceof Request ? input.url : String(input);
    const message = `Local Supabase stalled: no answer in ${ANSWER_LIMIT_MS / 1000} s from ${new URL(url).pathname}`;
    console.warn(message);
    throw new Error(message);
  }
};
const options = {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: fetchWithLimit },
};

export const adminClient = (): SupabaseClient =>
  createClient(env.url, env.service, options);

export interface TestOperator {
  id: string;
  email: string;
  client: SupabaseClient;
}

/** Creates a confirmed user and returns a client signed in as them (RLS applies). */
export async function createOperator(): Promise<TestOperator> {
  const email = `op-${randomUUID()}@example.test`;
  const password = "correct-horse-battery-1";
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  const client = createClient(env.url, env.anon, options);
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return { id: data.user.id, email, client };
}
