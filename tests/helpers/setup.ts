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

const env = localSupabaseEnv();
process.env.SUPABASE_URL ??= env.url;
process.env.SUPABASE_ANON_KEY ??= env.anon;
process.env.NEXT_PUBLIC_SUPABASE_URL ??= env.url;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= env.anon;
// The server settles credit reservations with a service_role client.
process.env.SUPABASE_SERVICE_ROLE_KEY ??= env.service;

