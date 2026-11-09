import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { localSupabaseEnv } from "./supabase-env";

const env = localSupabaseEnv();

export const adminClient = (): SupabaseClient =>
  createClient(env.url, env.service, { auth: { persistSession: false, autoRefreshToken: false } });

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
  const client = createClient(env.url, env.anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return { id: data.user.id, email, client };
}
