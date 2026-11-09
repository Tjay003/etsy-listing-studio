import WebSocket from "ws";

// Node 20 has no native WebSocket, which supabase-js's realtime client requires at construction.
(globalThis as { WebSocket?: unknown }).WebSocket ??= WebSocket;
