# Specification: Local Testing Readiness, Billing-Free Mode & Launch Preparation

Status: `ready-for-agent`
Parent Spec: [Specification: Etsy Full-Stack Listing Studio](../etsy-fullstack-studio/spec.md)

---

## Goal

Make **Etsy Full-Stack Listing Studio** 100% functional for local end-to-end testing right now **without paid AI API keys or billing/Stripe**, while keeping every production seam (`direct_api` LLM copywriting, OpenAI/NanoBanana image generation, Cloudflare R2, and Credit Wallet billing) cleanly toggleable via environment variables for deployment.

---

## Scope & Decisions

1. **Git Branch & Worktree Hygiene**
   - All Tickets 06–11 + Code Review fixes live on `integration/etsy-fullstack-studio` (`ef02be2`) in the `megamouth` worktree; `main` is still at `03fe1a4 Initial commit`.
   - Consolidate `integration/etsy-fullstack-studio` into `main` (preserving `design-handoff/`), prune dead `prunable` subagent worktrees, and delete the 7 merged temporary branches.

2. **Billing-Free Mode (`BILLING_ENABLED=false` default for now)**
   - Introduce `src/lib/feature-flags.ts` with `isBillingEnabled()` (`process.env.BILLING_ENABLED === "true"`).
   - When `false`, bypass credit balance checks and deductions in `copywriting-service.ts` and `scene-generation-service.ts` (never throw `InsufficientCreditsError`), and hide credit pills, `"Top up"` / `[PRICE]` paywalls, and credit cost badges in the UI.
   - Flipping `BILLING_ENABLED=true` restores the full `Credit Wallet` + ledger + top-up UI.

3. **AI Image Scene Generation Gate (`AI_SCENES_ENABLED`)**
   - Auto-enabled only when `OPENAI_API_KEY` or `GEMINI_API_KEY` is configured (or `ENABLE_MOCK_SCENES=true` / `NODE_ENV === "test"`).
   - When disabled: disable `"Generate Scenes"` in `SceneStudioPane` and `"Also generate 4 scenes each"` in `HarvestClientView` with a clear indicator (*"Paused until OPENAI_API_KEY or GEMINI_API_KEY is added"*), and return HTTP `503` from `POST .../scenes` instead of silently generating `FakeImageProvider` SVGs.
   - Re-enables automatically with zero code changes once API keys are added.

4. **End-to-End AliExpress Link Scraper + Manual Photo Storage**
   - Wire `HarvestClientView` (`/harvest`) <-> `extension/studio-bridge.js` <-> `extension/background.js` so pasting AliExpress URLs in the web UI genuinely drives the Chrome Extension's `Bulk Harvest Queue`, streams live queue progress/pause/resume/retry back to the UI, and optionally auto-enqueues copywriting jobs on ingest.
   - Remove hardcoded fake `queueItems` in `harvest-client.tsx` and fix `ExtensionStatusDot` to detect actual extension presence (`false` until `ETSY_EXTENSION_PONG`).
   - Add disk-backed `LocalDiskStorageService` fallback (`.scratch/local-storage/`) + `GET /api/storage/[...key]` route so manual photo uploads & scrubbed assets work locally without Cloudflare R2 keys.
   - Fix broken BrandLogo link `/products` -> `/catalog` in `src/app/(app)/layout.tsx`.

5. **Copywriter: Local CLI Worker (`claude` / `agy`) + Deploy API Readiness**
   - Keep `cli_queue` as the default local mode (`$0` API cost) and add `src/cli/worker.ts` (`pnpm jobs:worker`) to automatically claim queued jobs, generate the 48-tile Sharp contact sheet, invoke local `claude -p` or `agy -p` non-interactively, validate with `validateCopywritingDraft()`, and submit via `completeJob()`.
   - Prepare `direct_api` mode for deployment by supporting both `GEMINI_API_KEY` and `OPENAI_API_KEY` in `generateCopywritingDraftWithVision()`, and throwing an explicit configuration error in production if neither key is set.

6. **Image Metadata Cleaner (`/scrubber`) Polish**
   - Fix `before_metadata_bytes || 2400` display bug in `src/app/(app)/scrubber/page.tsx` so clean images accurately show `0 B` instead of `2.3 KB`.
   - Verify PNG/JPEG/WebP scrubbing, Forensics Audit Modal, and `.zip` export end-to-end.
