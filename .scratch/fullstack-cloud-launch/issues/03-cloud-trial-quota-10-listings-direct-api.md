# 03 - 10-Listing Cloud Trial Quota (`direct_api`)

Status: resolved

## Goal
Allow every new workspace to generate up to **10 free cloud listings** out of the box using the platform `GEMINI_API_KEY` (backed by Google AI Pro monthly credits), then prompt users to connect their local Claude/Antigravity worker once the 10-listing trial is reached.

## Tasks
1. Add migration `supabase/migrations/20261122000004_workspace_trial_quota.sql`:
   - Add `trial_listings_used int not null default 0` and `trial_listings_limit int not null default 10` to `public.workspaces`.
   - Change default `copywriting_mode` on new workspaces (or via `ensure_workspace`) to `'direct_api'` when `GEMINI_API_KEY` is configured, or keep configurable via env.
   - Add `consume_workspace_trial_listing(p_workspace_id uuid)` SECURITY DEFINER RPC that atomically increments `trial_listings_used` if `< trial_listings_limit` and returns `{ allowed, used, limit }`.
2. Enforce trial quota in `src/services/copywriting-service.ts` for `direct_api` jobs (before invoking Gemini/OpenAI) when `isBillingEnabled()` is `false`.
3. Return HTTP `402` / `429` with a clear structured error (`TRIAL_QUOTA_EXCEEDED`) and UI banner linking to `/settings` to switch to the Local Subscription Worker (`cli_queue`).

## Acceptance Criteria
- Workspaces can run up to 10 `direct_api` listings without a local CLI.
- The 11th `direct_api` request fails cleanly without calling Gemini and points the user to `/settings`.
- Local `cli_queue` jobs are never blocked by the cloud trial limit.

## Answer
Implemented the 10-listing cloud trial quota for `direct_api` mode:
- Added `supabase/migrations/20261122000004_workspace_trial_quota.sql` with `trial_listings_used`, `trial_listings_limit` (default `10`), and atomic `consume_workspace_trial_listing(p_workspace_id)` SECURITY DEFINER RPC.
- Added `TrialQuotaExceededError` (`TRIAL_QUOTA_EXCEEDED`) in `src/services/errors.ts` and `trial_listings_used`/`trial_listings_limit` fields on `Workspace` in `src/services/workspace-service.ts`.
- Added `consumeWorkspaceTrialQuota` in `src/services/copywriting-service.ts` (with fallback for unit-test mocks) and enforced it in `enqueueCopywritingJob` / `executeDirectApiJob` for `direct_api` when `!isBillingEnabled()`, leaving `cli_queue` unblocked.
- Updated `POST /api/workspaces/[workspaceId]/jobs` to return HTTP `402` with `code: "TRIAL_QUOTA_EXCEEDED"` and `settingsUrl: "/settings"`.
- Added `trialExceededBanner` in `src/components/studio/copywriter-pane.tsx` linking to `/settings` to connect the Local Subscription Worker.
- Added unit tests in `tests/unit/trial-quota.test.ts`.
