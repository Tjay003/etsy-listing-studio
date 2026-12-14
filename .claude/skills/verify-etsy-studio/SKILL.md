---
name: verify-etsy-studio
description: Drive the Etsy Listing Studio web app (Next.js on local Supabase) in a real browser and capture proof — screenshots, video, DB/disk side effects. Use to prove a UI or API change works the way a seller uses it (Harvest, Catalog, Studio copywriter, Cleaner/scrubber, Admin credits), for the Phase 4 "live browser proof" review lane, or when asked to verify/screenshot/E2E the app.
---

# Verify Etsy Listing Studio

Primary surface: the Next.js web app (`src/app`). Secondary surfaces not covered here: the Chrome extension (`extension/`) and the CLI worker (`pnpm jobs:worker`).

The harness is four Node scripts plus one journey file per feature. All commands run from the repo root in any shell (examples use `node`, which works in PowerShell and Git Bash).

```
node .claude/skills/verify-etsy-studio/scripts/launch.mjs            # start + doctor
node .claude/skills/verify-etsy-studio/scripts/doctor.mjs            # is it worth driving?
node .claude/skills/verify-etsy-studio/scripts/drive.mjs <feature>   # drive one journey, save evidence
node .claude/skills/verify-etsy-studio/scripts/drive.mjs all         # drive every journey, one PASS/FAIL line each
node .claude/skills/verify-etsy-studio/scripts/cleanup.mjs [--purge] # stop what launch started
```

Before a merge, run `corepack pnpm check:ship`: launch, generated types check, every journey, cleanup, integration tests. A hand-picked set of journeys is not enough; PR #22 broke one that was not picked.

## Safety and isolation (read first)

- `.env.local` points at the **remote production Supabase and the real R2 bucket**. The harness never uses it for data: `launch.mjs` sets every key found in `.env*` to `""` (Next only fills keys that are undefined), then sets the local Supabase URL/keys from `supabase status`. R2, Gemini, OpenAI, Discord and Vercel keys are blank, so storage falls back to local disk (`.scratch/local-storage/`) and no paid API can be called.
- The verify server runs on `http://127.0.0.1:3099` (override with `VERIFY_PORT`) and builds into `.verify/next` via `NEXT_DIST_DIR`, so it can run beside the user's `pnpm dev` on :3000 without corrupting `.next`.
- Local Supabase (Docker, API `127.0.0.1:55421`) is **shared** with `pnpm dev` and the integration tests. Never `supabase db reset` or `db:stop` from this skill. All journeys act as their own users, `verify-operator@studio.local` and `verify-admin@studio.local`, each with its own workspace, so the user's data is untouched.
- One instance at a time. `launch.mjs` refuses to start a second one and refuses a port that something else already answers on.

## Launch

`node .claude/skills/verify-etsy-studio/scripts/launch.mjs`

1. Checks `supabase status`. If the stack is down, runs `corepack pnpm db:start` (first start on an empty Docker volume applies all migrations; `config.toml` names `seed.sql` but no such file exists, so there is no seed data and the harness creates its own users and products).
2. Runs `supabase migration up --local`, which applies pending migrations without resetting anything. The local DB is often behind `supabase/migrations/`.
3. Spawns `node node_modules/next/dist/bin/next dev -p 3099 -H 127.0.0.1` detached, logs to `.verify/next.log`, records the pid in `.verify/instance.json`.
4. Ready = `/sign-in` returns 200 containing `Continue with Discord`, then the doctor passes, including an authenticated page render. It prints `READY: http://127.0.0.1:3099`. A cold compile takes 30–90 s.

Sign-in: journeys do not use the sign-in form. Local auth only redirects magic links to `127.0.0.1:3000` and rate-limits email to 2 per hour. Instead, `lib.mjs#sessionCookies` creates the user (service role, local only), generates a magic link server-side, exchanges it with `verifyOtp` through `@supabase/ssr`, and injects the session cookies into the browser context. The first authenticated page load provisions the user's workspace, shop and wallet.

## Doctor

`node .claude/skills/verify-etsy-studio/scripts/doctor.mjs`. Exit 0 = healthy. Prints PASS/FAIL for each check:

- recorded pid alive
- build dir is `.verify/next`
- local Supabase auth health
- instance was started against the current local Supabase URL
- `/sign-in` is served by this app
- an authenticated `GET /catalog` returns 200. This proves the server verifies local JWTs, so it is not pointed at remote Supabase.

Its only write: it creates `verify-operator@studio.local` if missing. `drive.mjs` runs the doctor quietly and refuses to drive if it fails. Run the doctor yourself whenever anything looks off, and again after any failed drive.

## Drive

`node .claude/skills/verify-etsy-studio/scripts/drive.mjs <feature>`. Features are the files in `scripts/journeys/`:

| feature | user path | needs |
|---|---|---|
| `harvest-photo-drop` | /harvest photo dropzone → product → /catalog → /studio | nothing |
| `catalog-details-and-trash` | /catalog Details modal, Move to Trash, Trash filter, Restore | a product (run harvest first) |
| `catalog-delete-forever` | /harvest two products → /catalog Move to Trash → Trash filter → Delete forever (Cancel, then confirm) → row, files and usage gone | nothing (creates its own products) |
| `catalog-trash-then-filter` | /catalog Move to Trash → Trash filter while the list is still refreshing → product is there | nothing (creates its own product) |
| `studio-copywriter-queue` | /studio/[id] Regenerate vision copy → queued job | a product with no active copy job |
| `studio-approve-export` | /harvest photo → /studio/[id] Batch Drop scenes, Gallery order (Move earlier), Alt text, typed price, Approve, `Pack (.zip)` (browser-built `listing.xlsx` + `images/`) → /catalog select → `Export listings (.zip)` | nothing (creates its own product) |
| `studio-approve-price` | /studio/[id] Approve on a product with no price → no price is invented → /catalog, /sheets | a product (run harvest first) |
| `sheets-approved-resync` | /sheets Needs approval row → /studio/[id] Approve → re-sync toast → /sheets Approved + pending | a product (run `studio-approve-export` first) |
| `sheets-script-version` | /sheets Test connection → v3 update notice → script window → Script v4 | nothing (Google's reply is mocked) |
| `scrubber` | /scrubber (sidebar "Cleaner") upload → audit → download clean file | nothing |
| `admin-credit-grant` | /admin as platform admin → Grant / Adjust credits for the operator | operator workspace exists (doctor creates it) |
| `shop-profile-save` | /shop-profiles rejected save keeps typed edits → good save → reload | nothing |
| `storage-full` | /harvest with the Workspace at its 2 GB quota → Storage full alert → Go to Trash → /catalog?status=trashed | nothing (fills and restores the usage counter itself) |

`VERIFY_HEADED=1` shows the browser. Journeys use Playwright (`playwright` devDependency, Chromium from `pnpm exec playwright install chromium`).

`drive.mjs all` picks up new journey files by itself. If a journey uses the newest product instead of making its own, add it to the `first` list in `drive.mjs`, after the one that prepares that product.

To add a journey, create `scripts/journeys/<feature>.mjs` that exports `default async function (ctx)`. Optionally `export const email = ADMIN_EMAIL` to act as the admin. `ctx` provides:
- `page`: Playwright, with `baseURL` set
- `admin`: a service-role supabase-js client for side-effect checks
- `shot(name, {fullPage})`
- `fact(key, value)`: records an observed side effect
- `photo(name, rgb)`: a 900×900 JPEG carrying EXIF, saved under `inputs/`
- `assert`, `sharp`, `dir`, `stamp`, `ROOT`

Selector rules:
- Prefer roles and accessible names: `getByRole("dialog", { name: "Move listing to Trash?" })`, `getByRole("row").filter({ hasText })`.
- The catalog renders a mobile list (`lg:hidden`) and a desktop `<table>`. At the harness's 1440px viewport, scope to `getByRole("row")` or add `.filter({ visible: true })`.

Each feature file in `features/` describes the journey step by step.

## Evidence

Every drive writes `.verify-evidence/<ISO-timestamp>-<feature>/` (gitignored) in the **main checkout**, even when run from a worktree, so the proof survives worktree deletion:
- `NN-<step>.png`: a screenshot of each key step and its end state. On failure there is also `NN-FAILURE.png`.
- `video.webm`: the whole drive.
- `inputs/`: fixtures uploaded. `downloads/`: files the app gave back.
- `result.json`: pass/fail, the error, `facts` (DB rows, wallet before/after, stored file metadata) and `problems` (page errors, console errors, HTTP 5xx).

The run ends by printing the folder path and file list.

Proof standards:
- Drive the real user path: clicks, file inputs, dialogs. Never call internal setters or test-only endpoints.
- Every journey checks a side effect as well as the screen: rows in `source_products`, `product_images`, `jobs`, `credit_wallets` or `credit_ledger`; bytes in `.scratch/local-storage/`; EXIF absent from the downloaded file.
- The only mock is the boundary the app already has. Copy jobs stop at `queued` because the CLI worker is a separate process.
- A journey that fails because a precondition is missing reports `PRECONDITION:`. Fix the precondition; never weaken the journey.

## Cleanup

`node .claude/skills/verify-etsy-studio/scripts/cleanup.mjs`

- Kills the process tree of the recorded pid only (`taskkill /T` on Windows; never by process name) and removes `.verify/instance.json`.
- Keeps the `.verify/next` build cache, so the next launch is faster.
- Never touches `.verify-evidence/`. It prints the evidence folders it kept.

`--purge` also deletes `.verify/` and the two verify auth users. Their workspace rows and local-storage files stay; that is harmless in the local DB.

Run cleanup after every failed launch before retrying.

## Gotchas

- **The server can vanish mid-session.** On 2026-12-13 it exited cleanly between drives with no error in `.verify/next.log`, probably stopped from outside (another agent session was active). If `drive.mjs` says no instance is running, run cleanup, then launch.
- **The local DB fills up with integration-test workspaces** (thousands). `/admin` pages them 25 at a time, but any admin data check must expect lots of unrelated rows.
- **Hydration warnings in `problems` are real.** They used to appear on most pages because Playwright's screenshot hides the text cursor by writing `style` on every input, and a shot taken before React hydrated caused a mismatch. `shot()` now passes `caret: "initial"`. Do the same if you call `page.screenshot` directly.
- Uploaded photos are stored without metadata (`hasExif: false` in harvest facts). Photos linked from a supplier URL are not copied, so they are not cleaned until export.
- `supabase-js` prints a Node ≤20 deprecation warning on every call. The repo wants Node ≥22.
