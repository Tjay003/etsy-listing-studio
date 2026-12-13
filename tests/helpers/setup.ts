import WebSocket from "ws";
import { vi } from "vitest";
import { localSupabaseEnv } from "./supabase-env";

// Node 20 has no native WebSocket, which supabase-js's realtime client requires at construction.
(globalThis as { WebSocket?: unknown }).WebSocket ??= WebSocket;

vi.mock("server-only", () => ({}));
// Route handlers call revalidatePath/revalidateTag, which throw outside a Next server.
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));

/**
 * Keys that reach hosted services (R2 storage, paid AI APIs, Vercel, Discord).
 * Tests must never inherit them from the shell or from .env.local; a test that
 * needs one sets its own fake value.
 */
export const HOSTED_SECRET_ENV_KEYS = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
  "R2_PUBLIC_BASE_URL",
  "GEMINI_API_KEY",
  "GEMINI_IMAGE_API_KEY",
  "GOOGLE_API_KEY",
  "OPENAI_API_KEY",
  "VERCEL_OIDC_TOKEN",
  "DISCORD_ANNOUNCEMENT_WEBHOOK_URL",
  "ELS_WORKER_TOKEN",
] as const;

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

/** Throws unless the URL points at the local Supabase stack. */
export function assertLocalSupabaseUrl(name: string, value: string | undefined) {
  let host = "";
  try {
    host = new URL(value ?? "").hostname;
  } catch {
    // Not a URL: fall through to the error below.
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `${name} must point at the local Supabase stack (127.0.0.1 or localhost), got "${value}". ` +
        "Unset it in this shell, or start the local stack with `pnpm exec supabase start`.",
    );
  }
}

for (const key of HOSTED_SECRET_ENV_KEYS) delete process.env[key];

const env = localSupabaseEnv();
process.env.SUPABASE_URL ??= env.url;
process.env.SUPABASE_ANON_KEY ??= env.anon;
process.env.NEXT_PUBLIC_SUPABASE_URL ??= env.url;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= env.anon;
// The server settles credit reservations with a service_role client.
process.env.SUPABASE_SERVICE_ROLE_KEY ??= env.service;
assertLocalSupabaseUrl("SUPABASE_URL", process.env.SUPABASE_URL);
assertLocalSupabaseUrl("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);

