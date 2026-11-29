# Spec: Audit Hardening (Nov 2026)

**Slug:** `audit-hardening`
**Status:** Spec + tickets written (2026-11-30); build pending in Orca with Claude CLI
**Source:** Repo audit of commit `ef9b293` (2026-11-28), report https://claude.ai/artifact/D1XiwPSfEWtAKTyHsoTaey
**Workflow:** ZejFlow — spec → tickets → build (`zej/audit-hardening/t<NN>` branches off `feat/audit-hardening`) → review gate → PR capsule
**Builders read:** `AGENTS.md`, this spec, [`context-map.md`](./context-map.md), their ticket. Nothing else needs re-exploring.
**Related ADRs:** [0001 Supabase](../../docs/adr/0001-supabase-for-multi-tenant-auth-db-storage.md), [0003 dual-mode copywriting](../../docs/adr/0003-dual-mode-copywriting-adapter-cli-and-api.md), [0004 credit wallet](../../docs/adr/0004-usage-based-credit-wallet-and-admin-grants.md)

---

## Problem

The Nov 2026 audit found that production (Vercel) and the app's core flows have gaps that cost money, leak data or break for users:

- **Jobs can hang and charge for nothing.** Cloud (`direct_api`) copy jobs that error stay `processing` forever, and a draft that fails validation is still charged. Worker jobs whose worker dies are never reclaimed. Two completes of the same job create two drafts.
- **Credits leak.** The wallet gate is "balance > 0", so parallel Batch / Auto-Build calls overspend; Cloud scene-prompt planning is never charged at all.
- **Uploads break on Vercel.** All three upload flows send every file in one request, over Vercel's 4.5 MB body limit.
- **Unauthenticated routes.** `/api/storage/[...key]` serves any workspace's files to anyone; `/api/scrubber` runs `sharp` for anyone. Server-side supplier image fetches have no SSRF guard. The extension session route and bridge are looser than they need to be.
- **UI drift.** `shadow-hard-xs` (73 uses) is undefined, supplier thumbnails break on hotlink protection, status colors are hard-coded for light mode, white text sits on orange, focus rings are missing.
- **Platform.** Next.js 14.2.35 has 3 critical RCE advisories; CI never runs integration tests or `next build`; Node 20 is EOL.

## Solution

Twenty-three tickets in six groups, each a vertical slice with its own failing test first:

1. **Jobs & credits (01–06):** every job ends; validate before charging; atomic completion; meter scene planning; reserve credits before paid calls; one shared API error helper.
2. **Uploads & access (07–11):** one file per request under 4 MB; workspace-scoped storage route; allowlisted image fetch; authenticated Cleaner with limits; session route without CORS and a pinned extension bridge.
3. **UI (12–14):** define missing tokens; referer-less supplier images; token-only status colors, `text-accent-on`, focus rings.
4. **Correctness (15–19):** validated draft edits; context edge cases; `maxDuration`; server-side Auto-Build; Analyze Inspo Image without CLI spawning.
5. **Platform (20–21):** CI integration + build on Node 22; Next.js 15 / React 19 upgrade.

6. **Local worker (22–23):** find agy's least-privilege flags, then sandbox the CLI worker (no permission bypass, per-job jail folder, no `cmd.exe`, process-tree kill, fenced supplier text, data-only output).

**Out of scope:** Tailwind 4, Members/invites, observability vendor.

## User Stories

1. As an Operator, when a Cloud copy run fails, I see the reason and a Retry button instead of an endless spinner, and I am not charged.
2. As an Operator running the local worker, if my laptop sleeps mid-job, the job is retried or marked failed within 15 minutes.
3. As a Platform Admin, every paid AI call shows in `credit_ledger`, and no Workspace can spend more credits than it holds.
4. As an Operator on production, I can upload 6 photos, drop back 4 scenes and clean 5 images without errors.
5. As an Operator, my supplier photos and scenes can only be fetched by members of my Workspace.
6. As an Operator in dark mode, banners, chips and buttons use the theme's colors and stay readable; I can navigate by keyboard and see focus.
7. As an Operator running the local worker, a malicious supplier listing cannot run commands or touch files on my PC.
8. As the maintainer, production runs a Next.js version with no critical or high advisories, and CI catches RLS and build regressions.

## Implementation Decisions

1. **A job always ends.** Every `processing` job reaches `completed`, `failed` or `cancelled`. Cloud jobs fail in-request; worker jobs are stale when `updated_at < now() − 15 min` and are re-queued once, then failed.
2. **No credits without a result.** Order is generate → validate → reserve/settle → save. Paid calls use `reserve_credits` → call → `settle_reservation`; a failed call settles 0.
3. **Every paid AI call is metered** with the existing pricing helpers (`src/lib/ai-usage-pricing.ts`) and ledger action types.
4. **One error contract.** `toHttpError(err)` maps typed errors from `src/services/errors.ts`; no substring matching; 5xx bodies are generic.
5. **Uploads: one file per request, ≤ 4 MB**, clear client message above that. Presigned R2 uploads are a later ticket.
6. **Storage is never public by accident.** Storage route serves only `workspaces/<own workspaceId>/…`; any route that runs `sharp` or a provider requires a session.
7. **Supplier image fetches are allowlisted** (AliExpress CDN hosts), `https` only, 15 s timeout, 15 MB cap, re-checked redirects.
8. **Design tokens are the only colors.** No hex or default-palette classes in components; every class must exist in the v3 preset (guard test).
9. **Next.js 15.5.29+ on Node 22**, done last on its own branch.
10. **The local worker never bypasses permissions.** Whatever the AI reads, the worst outcome is a rejected draft: CLI runs in a per-job temp folder, with no shell, read-only tools, and text passed only through files.
11. **Migrations run one at a time** (tickets 02, 03, 05, 16, 18 touch SQL). Each new SQL function is added to `tests/unit/sql-security-guardrails.test.ts`.

## Testing Seams

| Seam | Where | Used by tickets |
| --- | --- | --- |
| Service functions with a mocked `Db` | `copywriting-service.ts`, `scene-prompt-service.ts`, `scene-generation-service.ts`, `credit-wallet-service.ts` — see `tests/unit/cloud-metering.test.ts` for the mock pattern | 01, 03, 04, 05, 16 |
| Route handlers called directly with a `Request` | `tests/unit/storage-route.test.ts`, `tests/unit/worker-tokens-route.test.ts` | 06, 08, 10, 11, 15, 17 |
| Integration against local Supabase (`pnpm db:start`, `pnpm db:migrate:local`) | `tests/integration/*.test.ts` | 02, 03, 05, 16, 20 |
| SQL guardrail scan | `tests/unit/sql-security-guardrails.test.ts` | 02, 03, 05, 16 |
| Pure helpers | `src/lib/image-fetch.ts` (`tests/unit/image-fetch.test.ts`), new `src/lib/http-errors.ts` | 06, 09 |
| Source scan tests (new) | Tailwind class existence, hex color guard | 12, 14 |
| Extension contract | `tests/unit/studio-bridge-contract.test.ts` | 11 |

## Ticket list

| # | Ticket | Blocked by | Audit ref |
| --- | --- | --- | --- |
| 01 | Fail Cloud copy jobs cleanly and validate before charging | — | H1 |
| 02 | Reclaim stale processing jobs with a lease | — | H2 |
| 03 | Make job completion atomic | 02 (migration order) | M1, M13 |
| 04 | Charge credits for Cloud scene-prompt planning | 06 | new |
| 05 | Reserve credits before paid AI calls | 01, 03, 04 | M2 |
| 06 | Shared API error helper and Gemini key header | — | M8, M9 |
| 07 | One-file-per-request uploads under Vercel limits | 06 | H3 |
| 08 | Require workspace auth on the storage route | 06 | H4 |
| 09 | Guard server-side supplier image fetches | — | H5 |
| 10 | Require auth and limits on the Cleaner API | 07 | H6 |
| 11 | Lock down the extension session route and bridge | — | M10, M11 |
| 12 | Define missing Tailwind tokens | — | U1 |
| 13 | Load supplier thumbnails without a referer | — | U2 |
| 14 | Dark-mode status colors, text on orange, focus rings | 12 | U3–U5 |
| 15 | Validate manual draft edits | 06 | M7 |
| 16 | Context and scene-route edge cases | 05 (migration order) | M12 |
| 17 | Add max durations to provider routes | 01 | M4 |
| 18 | Run Cloud Auto-Build on the server (needs triage) | 05, 16 | M3 |
| 19 | Make Analyze Inspo Image work in production (needs triage) | 05 | M5 |
| 20 | CI integration tests, build step, Node 22 | — | CI |
| 21 | Upgrade to Next.js 15 and React 19 | 20, and all tickets that touch routes | C1 |
| 22 | Spike: find agy's least-privilege flags (human, needs signed-in agy) | — | C2 |
| 23 | Sandbox the local CLI worker | 22 | C2, M6 |

**Frontier at start:** 01, 02, 06, 09, 11, 12, 13, 20, 22 (batch 1–3 at a time; never two migration tickets together).

## Done when

- `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` and the new CI integration job pass.
- `pnpm audit --prod` shows 0 critical and 0 high.
- No `jobs` row stays `processing` past 15 minutes without a heartbeat.
- On the Vercel deployment: 6-photo raw upload, 4-scene drop-back and 5-image Cleaner run succeed.
- `.scratch/audit-hardening/pr-capsule.md` written (ZejFlow Phase 5).
