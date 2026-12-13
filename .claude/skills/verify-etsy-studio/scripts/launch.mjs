#!/usr/bin/env node
// Starts an isolated Next dev server on :3099 against LOCAL Supabase, then runs the doctor.
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  BASE_URL, DIST_DIR, LOG_FILE, PORT, ROOT, VERIFY_DIR,
  localSupabase, pidAlive, readInstance, serverEnv, writeInstance,
} from "./lib.mjs";
import { runDoctor } from "./doctor.mjs";

const existing = readInstance();
if (existing && pidAlive(existing.pid)) {
  console.log(`Verify instance already running (pid ${existing.pid}, ${existing.baseUrl}). Not starting a second one.`);
  process.exit((await runDoctor()) ? 0 : 1);
}

// Port must be free: never drive someone else's server.
try {
  await fetch(BASE_URL, { signal: AbortSignal.timeout(2000) });
  console.error(`Port ${PORT} is already answering and it is not a recorded verify instance. Free it or set VERIFY_PORT.`);
  process.exit(1);
} catch {
  /* nothing listening: good */
}

// Local Supabase: start it if down (shared with `pnpm dev`, never stopped by cleanup), apply pending migrations.
let sb;
try {
  sb = localSupabase();
} catch {
  console.log("Local Supabase is down; starting it (corepack pnpm db:start)...");
  execSync("corepack pnpm db:start", { cwd: ROOT, stdio: "inherit" });
  sb = localSupabase();
}
console.log("Applying pending local migrations (non-destructive)...");
execSync("corepack pnpm exec supabase migration up --local", { cwd: ROOT, stdio: "inherit" });

fs.mkdirSync(VERIFY_DIR, { recursive: true });
const out = fs.openSync(LOG_FILE, "w");
const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [nextBin, "dev", "-p", String(PORT), "-H", "127.0.0.1"], {
  cwd: ROOT,
  env: serverEnv(sb),
  detached: true,
  stdio: ["ignore", out, out],
  windowsHide: true,
});
child.unref();
writeInstance({
  pid: child.pid,
  port: PORT,
  baseUrl: BASE_URL,
  distDir: DIST_DIR,
  supabaseUrl: sb.url,
  logFile: path.relative(ROOT, LOG_FILE),
  startedAt: new Date().toISOString(),
});
console.log(`Started next dev (pid ${child.pid}) -> ${BASE_URL}, log ${LOG_FILE}`);

// Ready = sign-in page compiled and served, then the doctor's authenticated check passes.
const deadline = Date.now() + 240_000;
let up = false;
while (Date.now() < deadline) {
  if (!pidAlive(child.pid)) break;
  try {
    const res = await fetch(`${BASE_URL}/sign-in`, { signal: AbortSignal.timeout(60_000) });
    if (res.status === 200 && (await res.text()).includes("Continue with Discord")) {
      up = true;
      break;
    }
  } catch {
    /* still compiling */
  }
  await new Promise((r) => setTimeout(r, 1500));
}
if (!up) {
  console.error(`Server did not become ready. Tail of ${LOG_FILE}:\n${fs.readFileSync(LOG_FILE, "utf8").slice(-3000)}`);
  console.error("Run cleanup.mjs before retrying.");
  process.exit(1);
}
const healthy = await runDoctor();
console.log(healthy ? `READY: ${BASE_URL}` : "Launched but doctor FAILED - see above; run cleanup.mjs before retrying.");
process.exit(healthy ? 0 : 1);
