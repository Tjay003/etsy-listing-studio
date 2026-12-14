# Project Memory & Handoff

## System Brief (Anti-Drift)
- **What we are building:** **Etsy Listing Studio** — a multi-tenant Etsy seller workspace that turns supplier URLs/photos into verified, metadata-clean, SEO-ready Etsy listings and scene assets.
- **Core Pipeline:** `Harvest (Chrome Extension / Photo Drop)` → `Catalog (Bulk Queue & Status)` → `Studio (AI Copywriter + Free I2I Prompt Pack / Scene Studio + Sharp Metadata Scrub)` → `Export (Google Sheets Sync + browser-built Listing Export ZIP)`.
- **Non-Negotiable Invariants:**
  1. **Zero-hallucination grounding:** AI copy & scene prompts must inspect the 48-tile Sharp contact sheet + specs (`cli_queue` `$0` local CLI first, `direct_api` optional).
  2. **Clean assets:** All uploaded photos, slot templates and uploaded/generated scenes pass through `sharp` EXIF/C2PA metadata stripping (`image-metadata-scrubber.ts`).
  3. **Strict multi-tenancy:** Every table, storage path, and API route is scoped by `workspace_id` and `shop_profile_id` (see `GLOSSARY.md` & `docs/adr/`).

## Active Workspace & Branches
- **Primary repo**: `C:\Users\Tyrone James Bacolod\orca\projects\EtsyFullStack` (`main` → `https://github.com/Tjay003/etsy-listing-studio`)
- **Production URL**: `https://etsy-listing-studio-eight.vercel.app` (Vercel project `etsy-listing-studio`)
- **Next.js 15.5 / React 19**: route and page `params`/`searchParams`, `cookies()` and `createSupabaseServerClient()` are async (await them). Forms whose action can return an error need `onSubmit={submitKeepingEdits(action)}`, because React 19 resets a form after its action. ESLint 9 flat config (`eslint.config.mjs`).
- **Node 22**: `package.json` `engines.node >=22`; **GitHub CI is off** (`.github/workflows/ci.yml` is `disabled_manually`: jobs failed at startup, probably billing). The checks that run are the pre-commit hook (`.githooks/pre-commit`, turned on by `pnpm install`), `pnpm check:ship` before a merge, and Vercel's preview build. **TODO (owner):** set Node.js Version to 22.x in Vercel Project Settings → Build and Deployment (not done from the repo). Vercel reads `engines` first, and `>=22` may resolve to the newest major, so pin `22.x` there if Vercel warns.
- **Remote Supabase**: `etsy-listing-studio` (`ilarsrfsrncnvtmanenf`, `ap-southeast-1`). Agents can run remote SQL/migrations via `npx supabase db push` (CLI is logged in) or the PAT in `~/.gemini/config/mcp_config.json` (restart `agy` if `mcp_config.json` was updated mid-session).
- **Cloudflare R2**: Bucket `etsy-listing-studio-assets` (`8 MB` object / `8 GB` / `25,000` object free-tier guards).

## Current Runtime Mode (Local Testing)
- **Usage-Based Credit Wallet & Platform Admin**: Cloud AI (`direct_api`) enforces `credit_wallets` + `credit_ledger` unconditionally (`CREDITS_PER_USD=1000`, `GEMINI_COPY_MODEL=gemini-2.5-flash`). New Workspaces start at `0` credits until granted by a Platform Admin (`PLATFORM_ADMIN_EMAILS` env allowlist) in `/admin` (`MONTHLY_API_BUDGET_USD=10`). `BILLING_ENABLED` defaults to `false` (`src/lib/feature-flags.ts`), gating only self-serve checkout UI.
- **AI Scene Generation**: Disabled by default (`AI_SCENES_ENABLED=false`, returns `503` + disabled UI) until `OPENAI_API_KEY` or `GEMINI_API_KEY` is added to `.env.local` / production env.
- **Copywriter (`cli_queue` default)**: Uses local `pnpm jobs:worker` (`src/cli/worker.ts`) with `agy -p` first (`claude -p` fallback) + 48-tile Sharp contact sheet at `$0` API cost. Production `direct_api` supports `GEMINI_API_KEY` and `OPENAI_API_KEY`.
- **Storage**: Uses `LocalDiskStorageService` (`.scratch/local-storage/` served via `/api/storage/[...key]`) when Cloudflare `R2_*` env vars are unset; `MemoryStorageService` when `NODE_ENV=test`.

## Local Dev Commands (PowerShell)
```powershell
corepack pnpm db:start      # Local Supabase (127.0.0.1:55421, Mailpit 55424)
corepack pnpm dev          # Next.js on http://localhost:3000
corepack pnpm jobs:worker  # Local CLI worker (agy -> claude) for copywriting + scene.prompts
corepack pnpm check        # What the pre-commit hook runs: lint, typecheck, extension:check, test:unit
corepack pnpm check:ship   # Before every merge (needs Docker): all browser journeys, integration tests, generated types check
node scripts/ship.mjs <branch>  # Merge the open PR, wait for production, remove the branch and its worktree
```
- **Local Demo Account**: `demo@studio.local` (can use Magic Link on `/sign-in` and read it in Mailpit at `http://127.0.0.1:55424`).
- **Chrome Extension**: Load unpacked from `extension/` in `chrome://extensions`. Sign in at `http://localhost:3000` to auto-sync session via `extension/studio-bridge.js`. Includes AliExpress 1-click/bulk harvest AND **Universal Product Clipper Side Panel** (`extension/sidepanel.html` + right-click *"Clip to Listing Studio"* context menu) for scanning specs/images or pasting `Ctrl+V` snips on any site.

## Implemented MVP Features
- **Catalog (`/catalog`)**: Live copy status badges, `Batch Generate Copy` with `BatchQueueModal` overview + clear history (`DELETE .../jobs`), centralized `<ConfirmDialog />` for Trash & **Reset Built** (`POST .../products/reset`), `ScrapedDetailsModal` (`GET .../products/[productId]`), simplified status filter strip.
- **Harvest (`/harvest`)**: Live extension bulk queue bridge + raw photo dropzone + direct `Open in Studio →` links.
- **Studio (`/studio/[productId]`)**: Collapsible `ListingRail`, `CopywriterPane` with checklist/graph `CopywriterFlowModal` + `>_ Live CLI` stream console + 2-layer quality evals (`quality-eval.ts` + on-demand `Audit & Polish`) + **Reset versions**, and `SceneStudioPane` (Option B header with `>_` AI Flow Logs, **Free I2I Prompt Pack ($0)**, `Swap Image`, `.zip` download, batch drop-back + `sharp` scrub + **Download Clean Scenes (.zip)**).
- **Scrubber (`/scrubber`)**: `sharp` raw-pixel metadata stripper + Forensics Audit modal (collapsible chunk breakdown) + `.zip` export.
- **AI & SEO Rules (`/shop-profiles`)**: Exposes `voice`, `brand_profile`, `seo_rules`, `formatting_rules`, `description_structure`, `banned_language`, `policy_footer`, `scene_design_theme` (**Analyze Inspo Image**), and per-slot `templateImageKey` uploads (`POST .../shop-profiles/[shopId]/slot-template`) auto-bundled into Flow ZIPs.
- **Cloud Launch, Credits & Admin (`/settings`, `/credits`, `/admin`, `/sign-in`)**: Discord OAuth + single-fetch `user_profiles` sync, zero-start usage-based Credit Wallet (`settle_usage_credits` clamped at `0`), Platform Admin dashboard (`/admin` + `admin_adjust_credits` RPC gated by `PLATFORM_ADMIN_EMAILS`), scoped `els_wk_...` Workspace Worker Tokens + remote HTTP `cli_queue` worker (`--api-url` / `--token`), and env-gated Discord server invite/webhook.
## Agent Environment & Tool Pointers
- **Local migrations before tests**: Run `corepack pnpm db:migrate:local` (`supabase migration up --local`) after adding SQL migrations so integration tests see new RPCs/tables.
- **PowerShell route-group & `[param]` paths:** Quote `(app)` paths AND use `Get-ChildItem -LiteralPath` for `[workspaceId]`/`[productId]` folders (otherwise `[...]` is parsed as a wildcard). For text search, pipe `Get-ChildItem -Path "src" -Recurse -File | Select-String -Pattern ...` instead of `Select-String -Path "src\**\*"`.
- **SQL queries:** Check `src/services/*-service.ts` types or `supabase/migrations/` for exact column names before running raw SQL.
- **Fast test loop:** Run targeted `npx vitest run tests/unit/<file>.test.ts` during edits before running the full `corepack pnpm test:unit` suite.
- **Brave `/browser` bridge**: Sync `%LOCALAPPDATA%\BraveSoftware\Brave-Browser\User Data\DevToolsActivePort` to `%LOCALAPPDATA%\Google\Chrome\User Data\DevToolsActivePort` before invoking `/browser`.
- **Function time limits (Vercel)**: Provider and ZIP routes export `maxDuration = 300` + `runtime = "nodejs"`; provider fetches abort at 240 s (`src/lib/provider-timeout.ts`, override `PROVIDER_TIMEOUT_MS`). 300 s is the Hobby maximum with Fluid compute (Pro allows up to 800 s). The project lives under the `jemuzus-projects` Vercel team scope; its plan was not confirmed (the Vercel MCP needs team access). Check it before raising the limit.
- **Apps Script template (v4)**: Columns 1-13 are fixed; Drive link and Alt Texts are found by header. Operators update their script by hand, so payload changes must keep the frozen v3 script working (`tests/fixtures/apps-script-v3.gs.txt`, run in `tests/helpers/apps-script-sandbox.ts`). Drive photos need `STORAGE_LINK_SECRET` (32+ characters) in Vercel; without it, sync still works but sends no photos.
- **Worker sandbox check**: agy updates itself and has loosened its defaults before. After an agy or claude update, or a change to `src/lib/cli-sandbox.ts`, run `corepack pnpm exec tsx scripts/check-worker-sandbox.mts [agy|claude]` (attacks the real CLI with the worker's flags). Bump `WORKER_PROTOCOL_VERSION` when worker safety changes, so old downloaded workers are refused.
- **Subagent worktrees (Windows)**: Keep `Role` names short (`T02`, `T03`) when using `Workspace: "share"` so paths stay under Windows `MAX_PATH` (260 chars).
- **Migrations**: Source of truth is `supabase/migrations/` (run `corepack pnpm db:migrate:local` after adding files). `corepack pnpm exec supabase migration list` shows which ones production has. After a schema change, run `corepack pnpm db:types`.
- **Storage maintenance**: `GET /api/cron/storage-maintenance` (Vercel Cron, 03:00 UTC, needs `CRON_SECRET`) deletes products in Trash for more than 30 days, then recounts storage usage. `?dryRun=1` changes nothing; `STORAGE_DELETE_DRY_RUN=true` turns all permanent deletes into log lines. Uploads stop at 2 GB per Workspace.
