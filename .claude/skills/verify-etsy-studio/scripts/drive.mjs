#!/usr/bin/env node
// Drives one mapped feature in a real browser and saves evidence.
//   node .claude/skills/verify-etsy-studio/scripts/drive.mjs <feature>   (feature = a file in ./journeys)
//   node .claude/skills/verify-etsy-studio/scripts/drive.mjs all         (every journey, one PASS/FAIL line each)
//   VERIFY_HEADED=1 to watch it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import sharp from "sharp";
import {
  EVIDENCE_ROOT, OPERATOR_EMAIL, ROOT, adminClient, listFiles, localSupabase, requireInstance, sessionCookies,
} from "./lib.mjs";
import { runDoctor } from "./doctor.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const feature = process.argv[2];
const journeys = fs.readdirSync(path.join(HERE, "journeys")).map((f) => f.replace(/\.mjs$/, ""));
if (feature === "all") process.exit(driveAll() ? 0 : 1);
if (!feature || !journeys.includes(feature)) {
  console.error(`Usage: drive.mjs <feature>|all\nFeatures: ${journeys.join(", ")}`);
  process.exit(2);
}

const inst = requireInstance();
if (!(await runDoctor({ quiet: true }))) {
  console.error("Doctor failed; refusing to drive. Run doctor.mjs for details.");
  process.exit(1);
}

const journey = await import(pathToFileURL(path.join(HERE, "journeys", `${feature}.mjs`)).href);
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = path.join(EVIDENCE_ROOT, `${stamp}-${feature}`);
const inputs = path.join(dir, "inputs");
fs.mkdirSync(inputs, { recursive: true });

const sb = localSupabase();
const admin = adminClient(sb);
const email = journey.email ?? OPERATOR_EMAIL;
const cookies = await sessionCookies(sb, email);

const browser = await chromium.launch({ headless: !process.env.VERIFY_HEADED });
const context = await browser.newContext({
  baseURL: inst.baseUrl,
  viewport: { width: 1440, height: 900 },
  recordVideo: { dir, size: { width: 1440, height: 900 } },
  acceptDownloads: true,
});
await context.addCookies(cookies.map((c) => ({ name: c.name, value: c.value, url: inst.baseUrl })));
await context.addInitScript(() => {
  try { localStorage.setItem("theme", "light"); } catch { /* ignore */ }
});
const page = await context.newPage();
page.setDefaultTimeout(30_000);

const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") problems.push(`console.error: ${m.text().split("\n")[0].slice(0, 300)}`); });
page.on("response", (r) => { if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.url()}`); });

let n = 0;
const facts = {};
const ctx = {
  page, admin, sb, email, dir, stamp, assert, sharp, ROOT,
  /**
   * Screenshot named NN-<name>.png in the run folder (full page unless { fullPage: false }).
   * `caret: "initial"`: the default writes an inline style on every input, and a shot taken before
   * hydration then makes React report a mismatch that real users never get.
   */
  shot: async (name, { fullPage = true } = {}) =>
    page.screenshot({ path: path.join(dir, `${String(++n).padStart(2, "0")}-${name}.png`), fullPage, caret: "initial" }),
  /** Record an observed side effect for result.json. */
  fact: (key, value) => { facts[key] = value; console.log(`  fact ${key}: ${JSON.stringify(value)}`); },
  /** JPEG with EXIF (Make/Model/GPS-free) written to inputs/, returned as a path. */
  photo: async (name, rgb) => {
    const file = path.join(inputs, name);
    await sharp({ create: { width: 900, height: 900, channels: 3, background: rgb } })
      .withExif({ IFD0: { Make: "VerifyCam", Model: "Harness-1", Software: "verify-etsy-studio" } })
      .jpeg({ quality: 88 })
      .toFile(file);
    return file;
  },
};

let ok = true;
let error = null;
const startedAt = new Date().toISOString();
console.log(`Driving ${feature} as ${email} -> ${inst.baseUrl}`);
try {
  await journey.default(ctx);
} catch (e) {
  ok = false;
  error = e.stack ?? String(e);
  try { await ctx.shot("FAILURE", { fullPage: false }); } catch { /* page may be gone */ }
}
const video = page.video();
await context.close();
await browser.close();
if (video) fs.renameSync(await video.path(), path.join(dir, "video.webm"));

fs.writeFileSync(
  path.join(dir, "result.json"),
  JSON.stringify({ feature, ok, email, baseUrl: inst.baseUrl, startedAt, finishedAt: new Date().toISOString(), facts, problems, error }, null, 2),
);
console.log(`\n${ok ? "PASS" : "FAIL"} ${feature}${error ? `\n${error}` : ""}`);
if (problems.length) console.log(`Browser problems (${problems.length}):\n  ${problems.slice(0, 15).join("\n  ")}`);
console.log(`\nEvidence: ${dir}`);
for (const f of listFiles(dir)) console.log(`  ${path.relative(dir, f)}`);
process.exit(ok ? 0 : 1);

/** Runs every journey in its own process. Prints the full output of the ones that fail. */
function driveAll() {
  // These use the newest product, so each must follow the one that prepares it. The rest make their own data.
  const first = [
    "harvest-photo-drop", "catalog-details-and-trash", "studio-copywriter-queue", "studio-approve-price",
    "studio-approve-export", "sheets-approved-resync",
  ];
  const failed = [];
  for (const name of [...first, ...journeys.filter((j) => !first.includes(j))]) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name], { encoding: "utf8" });
    const ok = run.status === 0;
    if (!ok) failed.push(name);
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n${run.stdout}${run.stderr}`}`);
  }
  console.log(`${journeys.length - failed.length} of ${journeys.length} journeys passed${failed.length ? `. Failed: ${failed.join(", ")}` : ""}`);
  return failed.length === 0;
}
