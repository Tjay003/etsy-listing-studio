// Merges a branch's open PR, waits for production, then cleans up the branch and its worktree.
//   node scripts/ship.mjs <branch> [--no-check] [--migrations-applied] [--clean-up]
//     --no-check            skip the check:ship record (docs-only changes)
//     --migrations-applied  the PR's new migrations are already on the hosted database
//     --clean-up            the PR is already merged: only wait for production and clean up
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PRODUCTION = "https://etsy-listing-studio-eight.vercel.app";
const [branch, ...flags] = process.argv.slice(2);
if (!branch || branch.startsWith("--")) stop("Usage: node scripts/ship.mjs <branch> [--no-check] [--migrations-applied] [--clean-up]");

const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const git = (...args) => run("git", ...args);
const commonDir = git("rev-parse", "--path-format=absolute", "--git-common-dir");
// Work from the main checkout: the branch's own worktree is deleted at the end.
process.chdir(path.dirname(commonDir));

git("fetch", "-q", "origin");
const pr = JSON.parse(run("gh", "pr", "view", branch, "--json", "number,state,headRefOid,files"));
const sha = pr.headRefOid;
// Also protects the clean-up: commits made after the merge would be deleted with the branch.
if (git("rev-parse", branch) !== sha) stop(`Local ${branch} and PR #${pr.number} are on different commits. Push or pull first.`);
if (pr.state === "OPEN") {
  if (!flags.includes("--no-check") && !fs.existsSync(path.join(commonDir, "ship-checks", sha))) {
    stop(`No check:ship pass is recorded for ${sha.slice(0, 7)}. Run corepack pnpm check:ship in the branch's worktree.`);
  }
  const migrations = pr.files.map((f) => f.path).filter((f) => f.startsWith("supabase/migrations/"));
  if (migrations.length && !flags.includes("--migrations-applied")) {
    stop(`Apply these to the hosted database first, then add --migrations-applied:\n  ${migrations.join("\n  ")}`);
  }
  await deployed(sha, "preview");
  run("gh", "pr", "merge", String(pr.number), "--merge", "--match-head-commit", sha);
  console.log(`PASS  merged PR #${pr.number}`);
} else if (pr.state !== "MERGED") {
  stop(`PR #${pr.number} is ${pr.state}.`);
} else if (!flags.includes("--clean-up")) {
  stop(`PR #${pr.number} is already merged. Add --clean-up to delete the branch and its worktree.`);
}

const merge = JSON.parse(run("gh", "pr", "view", String(pr.number), "--json", "mergeCommit")).mergeCommit.oid;
await deployed(merge, "production");
const page = await fetch(`${PRODUCTION}/sign-in`);
if (!page.ok) stop(`${PRODUCTION}/sign-in answered ${page.status}. Nothing was cleaned up.`);
console.log("PASS  production sign-in page answers 200");

git("fetch", "-q", "origin");
if (git("branch", "--show-current") === "main") {
  attempt("main checkout updated", () => git("merge", "--ff-only", "origin/main"));
}

const worktree = git("worktree", "list", "--porcelain")
  .split(/\r?\n\r?\n/)
  .find((block) => block.split(/\r?\n/).includes(`branch refs/heads/${branch}`))
  ?.match(/^worktree (.+)$/m)[1];
if (worktree && path.resolve(worktree) !== process.cwd()) {
  attempt("worktree removed", () => {
    if (git("-C", worktree, "status", "--porcelain")) throw new Error(`${worktree} has uncommitted changes`);
    // git worktree remove fails on long node_modules paths on Windows. rmSync does not follow links.
    fs.rmSync(worktree, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    git("worktree", "prune");
  });
}
attempt("local branch deleted", () => git("branch", "-d", branch));
attempt("remote branch deleted", () => {
  if (git("ls-remote", "--heads", "origin", branch)) git("push", "-q", "origin", "--delete", branch);
});

/** Waits for Vercel's commit status. */
async function deployed(commit, name) {
  for (const deadline = Date.now() + 15 * 60_000; Date.now() < deadline; ) {
    const { state } = JSON.parse(run("gh", "api", `repos/{owner}/{repo}/commits/${commit}/status`));
    if (state === "success") return console.log(`PASS  ${name} deployed (${commit.slice(0, 7)})`);
    if (state !== "pending") stop(`${name} deploy: ${state} (${commit.slice(0, 7)})`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
  stop(`${name} deploy did not finish in 15 minutes (${commit.slice(0, 7)})`);
}

/** Clean-up step: a failure is reported but does not stop the others. */
function attempt(name, fn) {
  try {
    fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`FAIL  ${name}: ${(e.stderr || e.message).trim()}`);
  }
}

function stop(message) {
  console.error(`STOP  ${message}`);
  process.exit(1);
}
