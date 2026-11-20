# Project Memory & Handoff

## Active Workspace & Branches
- **Primary repo**: `C:\Users\Tyrone James Bacolod\orca\projects\EtsyFullStack` (`main`)
- **Active dev worktree**: `C:\Users\Tyrone James Bacolod\orca\workspaces\EtsyFullStack\megamouth` (`integration/etsy-fullstack-studio`, synced with `main`)

## Current Runtime Mode (Local Testing)
- **Billing-Free Mode**: `BILLING_ENABLED` defaults to `false` (`src/lib/feature-flags.ts`) — credit checks, top-up UI, and cost badges are hidden/bypassed. Flip `BILLING_ENABLED=true` when payments are ready.
- **AI Scene Generation**: Disabled by default (`AI_SCENES_ENABLED=false`, returns `503` + disabled UI) until `OPENAI_API_KEY` or `GEMINI_API_KEY` is added to `.env.local` / production env.
- **Copywriter (`cli_queue` default)**: Uses local `pnpm jobs:worker` (`src/cli/worker.ts`) with `agy -p` first (`claude -p` fallback) + 48-tile Sharp contact sheet at `$0` API cost. Production `direct_api` supports `GEMINI_API_KEY` and `OPENAI_API_KEY`.
- **Storage**: Uses `LocalDiskStorageService` (`.scratch/local-storage/` served via `/api/storage/[...key]`) when Cloudflare `R2_*` env vars are unset; `MemoryStorageService` when `NODE_ENV=test`.

## Local Dev Commands (in `megamouth`, PowerShell)
```powershell
corepack pnpm db:start      # Local Supabase (127.0.0.1:55421, Mailpit 55424)
corepack pnpm dev          # Next.js on http://localhost:3000
corepack pnpm jobs:worker  # Local CLI copywriter worker (agy -> claude)
```
- **Chrome Extension**: Load unpacked from `extension/` in `chrome://extensions`. Sign in at `http://localhost:3000` to auto-sync session via `extension/studio-bridge.js`.

## Implemented MVP Features
- **Catalog (`/catalog`)**: Live copy status badges, `Select ungenerated`, `Batch Generate Copy` with live polling, `ScrapedDetailsModal` (`GET .../products/[productId]`), responsive compact cards (`< xl`).
- **Harvest (`/harvest`)**: Live extension bulk queue bridge + raw photo dropzone.
- **Studio (`/studio/[productId]`)**: Collapsible `ListingRail`, `CopywriterPane` with n8n-style `CopywriterFlowModal` + `POST .../jobs/[jobId]/cancel`, `SceneStudioPane` (gated until API keys).
- **Scrubber (`/scrubber`)**: `sharp` raw-pixel metadata stripper + Forensics Audit modal + `.zip` export.
- **AI & SEO Rules (`/shop-profiles`)**: Exposes `voice`, `brand_profile`, `seo_rules`, `formatting_rules`, `description_structure`, `banned_language`, `policy_footer`.

## Deploy Checklist (Later)
1. Set `GEMINI_API_KEY` / `OPENAI_API_KEY` (auto-enables Scene Studio & `direct_api` copywriting).
2. Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_BASE_URL`.
3. Add production `https://...` origin to `extension/manifest.json`.
4. Set `BILLING_ENABLED=true` once Stripe/billing is wired.
