#!/usr/bin/env node
// Is the verify instance worth driving? Exit 0 = yes. Only side effect: ensures the verify operator user exists.
import { pathToFileURL } from "node:url";
import { BASE_URL, DIST_DIR, OPERATOR_EMAIL, localSupabase, pidAlive, readInstance, sessionCookies } from "./lib.mjs";

export async function runDoctor({ quiet = false } = {}) {
  const results = [];
  const check = async (name, fn) => {
    try {
      const detail = await fn();
      results.push({ name, ok: true, detail: detail ?? "" });
    } catch (e) {
      results.push({ name, ok: false, detail: e.message });
    }
  };

  const inst = readInstance();
  await check("instance recorded and process alive", () => {
    if (!inst) throw new Error("no .verify/instance.json (run launch.mjs)");
    if (!pidAlive(inst.pid)) throw new Error(`pid ${inst.pid} is not running`);
    return `pid ${inst.pid} on ${inst.baseUrl}`;
  });
  await check("isolated build dir (not .next)", () => {
    if (inst?.distDir !== DIST_DIR) throw new Error(`distDir is ${inst?.distDir}`);
    return inst.distDir;
  });

  let sb = null;
  await check("local Supabase reachable", async () => {
    sb = localSupabase();
    const res = await fetch(`${sb.url}/auth/v1/health`, { headers: { apikey: sb.anon } });
    if (!res.ok) throw new Error(`auth health ${res.status}`);
    return sb.url;
  });
  await check("instance points at this local Supabase", () => {
    if (!sb || inst?.supabaseUrl !== sb.url) throw new Error(`instance=${inst?.supabaseUrl} local=${sb?.url}`);
    return "match";
  });
  await check("sign-in page served by this app", async () => {
    const res = await fetch(`${BASE_URL}/sign-in`, { redirect: "manual" });
    const html = await res.text();
    if (res.status !== 200 || !html.includes("Continue with Discord")) throw new Error(`status ${res.status}, marker missing`);
    return "200 + marker";
  });
  await check("authenticated /catalog renders (server verifies local JWT, workspace provisions)", async () => {
    if (!sb) throw new Error("skipped: no Supabase");
    const cookies = await sessionCookies(sb, OPERATOR_EMAIL);
    const res = await fetch(`${BASE_URL}/catalog`, {
      redirect: "manual",
      headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
    });
    if (res.status !== 200) throw new Error(`status ${res.status} -> ${res.headers.get("location") ?? ""}`);
    return "200";
  });

  if (!quiet) {
    for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`);
  }
  return results.every((r) => r.ok);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ok = await runDoctor();
  console.log(ok ? "DOCTOR: healthy" : "DOCTOR: NOT healthy - do not drive");
  process.exit(ok ? 0 : 1);
}
