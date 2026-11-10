import WebSocket from "ws";
import { vi } from "vitest";
import { localSupabaseEnv } from "./supabase-env";

// Node 20 has no native WebSocket, which supabase-js's realtime client requires at construction.
(globalThis as { WebSocket?: unknown }).WebSocket ??= WebSocket;

vi.mock("server-only", () => ({}));

const env = localSupabaseEnv();
process.env.SUPABASE_URL ??= env.url;
process.env.SUPABASE_ANON_KEY ??= env.anon;
process.env.NEXT_PUBLIC_SUPABASE_URL ??= env.url;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= env.anon;

