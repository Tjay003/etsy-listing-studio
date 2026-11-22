import { execSync } from "node:child_process";

/**
 * Resolves the local Supabase connection settings. Uses env vars when set
 * (CI), otherwise asks the running local stack via `supabase status`.
 */
function loadFromCli(): Record<string, string> {
  const raw = execSync("corepack pnpm exec supabase status -o env", {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function localSupabaseEnv() {
  const url = process.env.SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && anon && service) return { url, anon, service };
  try {
    const s = loadFromCli();
    return {
      url: s.API_URL || "http://127.0.0.1:55421",
      anon: s.ANON_KEY ?? s.PUBLISHABLE_KEY ?? "test-anon-key",
      service: s.SERVICE_ROLE_KEY ?? s.SECRET_KEY ?? "test-service-role-key",
    };
  } catch {
    return {
      url: url || "http://127.0.0.1:55421",
      anon: anon || "test-anon-key",
      service: service || "test-service-role-key",
    };
  }
}
