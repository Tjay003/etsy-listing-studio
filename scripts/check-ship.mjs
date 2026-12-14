// The step before every merge: everything the pre-commit hook does not run.
//   corepack pnpm check:ship
// Needs Docker. Uses local Supabase only. A pass on a clean commit is recorded for scripts/ship.mjs.
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const HARNESS = ".claude/skills/verify-etsy-studio/scripts";
const results = [];

function step(name, command) {
  console.log(`\n=== ${name}: ${command}`);
  const startedAt = Date.now();
  const ok = spawnSync(command, { stdio: "inherit", shell: true }).status === 0;
  results.push({ name, ok, seconds: Math.round((Date.now() - startedAt) / 1000) });
  return ok;
}

// launch goes first: it starts local Supabase and applies pending migrations, which the tests need.
const launched = step("launch", `node ${HARNESS}/launch.mjs`);
if (launched) {
  step("database types", "node scripts/db-types.mjs --check");
  step("journeys", `node ${HARNESS}/drive.mjs all`);
}
step("cleanup", `node ${HARNESS}/cleanup.mjs`);
// After cleanup, so the dev server and the tests do not compete for memory.
if (launched) step("integration tests", "corepack pnpm exec vitest run tests/integration tests/cli-worker.test.ts");

console.log("\n=== check:ship");
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name} (${r.seconds}s)`);
if (!results.every((r) => r.ok)) process.exit(1);

const git = (args) => execSync(`git ${args}`, { encoding: "utf8" }).trim();
if (git("status --porcelain")) {
  console.log("Passed, but not recorded: the folder has uncommitted changes. Commit, then run it again before shipping.");
} else {
  const dir = path.join(git("rev-parse --path-format=absolute --git-common-dir"), "ship-checks");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, git("rev-parse HEAD")), new Date().toISOString());
  console.log("Recorded for this commit. Ship it with: node scripts/ship.mjs <branch>");
}
