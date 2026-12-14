// Shared helpers for the verify-etsy-studio harness. Imported by launch/doctor/drive/cleanup.
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

// supabase-js needs a WebSocket global on Node 20.
globalThis.WebSocket ??= WebSocket;

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
export const PORT = Number(process.env.VERIFY_PORT || 3099);
export const BASE_URL = `http://127.0.0.1:${PORT}`;
export const VERIFY_DIR = path.join(ROOT, ".verify");
export const DIST_DIR = ".verify/next"; // relative: Next requires distDir inside the project
export const STATE_FILE = path.join(VERIFY_DIR, "instance.json");
export const LOG_FILE = path.join(VERIFY_DIR, "next.log");
// Evidence goes to the MAIN checkout, even when run from a git worktree, so deleting a worktree keeps the proof.
function mainCheckoutRoot() {
  try {
    const commonDir = execSync("git rev-parse --path-format=absolute --git-common-dir", { cwd: ROOT, encoding: "utf8" }).trim();
    return path.dirname(commonDir);
  } catch {
    return ROOT;
  }
}
export const EVIDENCE_ROOT = path.join(mainCheckoutRoot(), ".verify-evidence");
export const LOCAL_STORAGE_ROOT = path.join(ROOT, ".scratch", "local-storage");
export const OPERATOR_EMAIL = "verify-operator@studio.local";
export const ADMIN_EMAIL = "verify-admin@studio.local";

// Keys blanked even if they only come from the shell: anything that reaches a paid or remote system.
const ALWAYS_BLANK = [
  "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME", "R2_PUBLIC_BASE_URL",
  "GEMINI_API_KEY", "OPENAI_API_KEY", "VERCEL_OIDC_TOKEN",
  "DISCORD_ANNOUNCEMENT_WEBHOOK_URL", "DISCORD_GUILD_ID", "DISCORD_INVITE_URL",
];

/** Local Supabase connection from `supabase status`. Refuses anything that is not the local stack. */
export function localSupabase() {
  let raw;
  try {
    raw = execSync("corepack pnpm exec supabase status -o env", {
      cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e) {
    throw new Error(`Local Supabase is not running (supabase status failed). Start it with: corepack pnpm db:start\n${e.stderr ?? e.message}`);
  }
  const s = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) s[m[1]] = m[2];
  }
  const url = s.API_URL;
  const anon = s.ANON_KEY ?? s.PUBLISHABLE_KEY;
  const service = s.SERVICE_ROLE_KEY ?? s.SECRET_KEY;
  if (!url || !anon || !service) throw new Error("supabase status did not return API_URL / ANON_KEY / SERVICE_ROLE_KEY");
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(url)) {
    throw new Error(`Refusing non-local Supabase URL: ${url}`);
  }
  return { url, anon, service };
}

/** Every key defined in the repo's .env files (values ignored). */
function dotenvKeys() {
  const keys = new Set();
  for (const name of [".env", ".env.local", ".env.development", ".env.development.local"]) {
    const file = path.join(ROOT, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").replace(/^﻿/, "").split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (m) keys.add(m[1]);
    }
  }
  return keys;
}

/**
 * Env for the verify server. Next only fills keys from .env.local that are undefined, so blanking
 * every .env key ("" counts as defined) keeps remote Supabase, R2, AI keys and webhooks out.
 */
export function serverEnv(sb) {
  const env = { ...process.env };
  for (const k of [...dotenvKeys(), ...ALWAYS_BLANK]) env[k] = "";
  Object.assign(env, {
    NEXT_DIST_DIR: DIST_DIR,
    PORT: String(PORT),
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: sb.url,
    SUPABASE_URL: sb.url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: sb.anon,
    SUPABASE_ANON_KEY: sb.anon,
    SUPABASE_SERVICE_ROLE_KEY: sb.service,
    PLATFORM_ADMIN_EMAILS: ADMIN_EMAIL,
  });
  return env;
}

export function readInstance() {
  if (!fs.existsSync(STATE_FILE)) return null;
  return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
}

export function writeInstance(state) {
  fs.mkdirSync(VERIFY_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

export function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Kills the process tree rooted at a pid this harness started. Never kills by name. */
export function killTree(pid) {
  if (!pidAlive(pid)) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try { process.kill(-pid, "SIGTERM"); } catch { process.kill(pid, "SIGTERM"); }
  }
}

export function adminClient(sb) {
  return createClient(sb.url, sb.service, { auth: { autoRefreshToken: false, persistSession: false } });
}

/** Creates the user if missing (local stack only), then returns @supabase/ssr session cookies. */
export async function sessionCookies(sb, email) {
  const admin = adminClient(sb);
  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error && !/already/i.test(created.error.message)) {
    throw new Error(`createUser(${email}) failed: ${created.error.message}`);
  }
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data?.properties?.hashed_token) throw new Error(`generateLink failed: ${error?.message}`);

  const jar = [];
  const ssr = createServerClient(sb.url, sb.anon, {
    cookies: {
      getAll: () => jar,
      setAll: (list) => {
        for (const c of list) {
          const i = jar.findIndex((x) => x.name === c.name);
          if (i >= 0) jar[i] = c;
          else jar.push(c);
        }
      },
    },
  });
  const { error: otpErr } = await ssr.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" });
  if (otpErr) throw new Error(`verifyOtp failed: ${otpErr.message}`);
  const cookies = jar.filter((c) => c.value);
  if (!cookies.length) throw new Error("No session cookies captured");
  return cookies;
}

export function requireInstance() {
  const inst = readInstance();
  if (!inst || !pidAlive(inst.pid)) {
    throw new Error("No verify instance running. Launch it first: node .claude/skills/verify-etsy-studio/scripts/launch.mjs");
  }
  return inst;
}

export function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? listFiles(full) : [full];
  });
}

/** Finds a user by email. Not listUsers: the local DB holds thousands of test users and it returns 1,000 at most. */
export async function findUser(admin, email) {
  const { data } = await admin.auth.admin.generateLink({ type: "recovery", email });
  return data?.user ?? null;
}

/** Workspace owned by a verify user (provisioned on their first authenticated page load). */
export async function workspaceIdFor(admin, email) {
  const user = await findUser(admin, email);
  if (!user) throw new Error(`No auth user ${email}`);
  const { data: ws, error } = await admin.from("workspaces").select("id").eq("owner_id", user.id).limit(1).maybeSingle();
  if (error || !ws) throw new Error(`No workspace for ${email} (load any app page as that user first)`);
  return ws.id;
}

/** Newest live product in a workspace, or a precondition error naming the journey that creates one. */
export async function newestProduct(admin, workspaceId) {
  const { data } = await admin
    .from("source_products")
    .select("id,title,item_number")
    .eq("workspace_id", workspaceId)
    .is("trashed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) throw new Error("PRECONDITION: workspace has no live product. Drive harvest-photo-drop first.");
  return data;
}

/** Creates a live product with one photo through /harvest, as a seller would. */
export async function harvestProduct({ page, admin, photo, assert, stamp }, name, rgb) {
  const title = `${name} ${stamp.slice(0, 19)}`;
  await page.goto("/harvest");
  await page.getByRole("heading", { name: "Add Products" }).waitFor();
  await page
    .locator('#dropzone input[type="file"]')
    .setInputFiles([await photo(`${name.replaceAll(" ", "-").toLowerCase()}.jpg`, rgb)]);
  await page.getByPlaceholder("Hand-poured candle tin, amber glass").fill(title);
  await page.getByRole("button", { name: /^Create product/ }).click();
  const openInStudio = page.getByRole("link", { name: "Open in Studio →" });
  await openInStudio.waitFor({ timeout: 90_000 });
  const id = (await openInStudio.getAttribute("href")).split("/").pop();
  const { data, error } = await admin.from("source_products").select("workspace_id").eq("id", id).single();
  assert.ifError(error);
  return { id, title, workspaceId: data.workspace_id };
}
