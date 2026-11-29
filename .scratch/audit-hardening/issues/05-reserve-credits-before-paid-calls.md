# 05: Reserve credits before paid AI calls

**Parent Spec:** [Audit Hardening](../spec.md)
**Status:** `resolved`
**Blocked by:** 01, 03, 04
**Audit ref:** M2
**Estimated Effort:** Medium

## Problem
The Credit Wallet gate is "balance > 0", checked before the call. Batch Generate and Cloud Auto-Build fire calls in parallel, so a wallet with 1 credit can run many paid generations. `settle_usage_credits` clamps at 0, so the platform pays the difference.

## What to do
1. Migration: `credit_reservations` table (`id`, `workspace_id`, `credits`, `action_type`, `expires_at`, `settled_at`) with RLS (members select only) and two security-definer RPCs:
   - `reserve_credits(p_workspace_id, p_credits, p_action_type)` → locks the wallet row, raises `insufficient credits` if `available − active reservations < p_credits`, returns the reservation id.
   - `settle_reservation(p_reservation_id, p_actual_credits, p_provider, p_product_id, p_estimated_usd_cost, p_metadata)` → deducts the actual amount (same ledger shape as `settle_usage_credits`) and closes the reservation. Reservations older than 10 minutes stop counting.
2. Estimates: Cloud copy and scene planning = a per-model ceiling constant in `ai-usage-pricing.ts`; scenes = `count × PROVIDER_UNIT_COSTS[provider]`.
3. Use reserve → call → settle in `executeDirectApiJob`, `planScenePromptsViaCloudApi` and `generateScenesForProduct`. On provider error, settle with 0.
4. Keep `settle_usage_credits` for existing callers.
5. Show the estimated cost on Batch Generate and Generate buttons (design handoff: `3 selected · 51 cr`).

## Files
- `supabase/migrations/<new>_credit_reservations.sql`
- `src/services/credit-wallet-service.ts`, `copywriting-service.ts`, `scene-prompt-service.ts`, `scene-generation-service.ts`
- `tests/unit/sql-security-guardrails.test.ts`

## Test first
- Integration: wallet with 10 credits, 5 parallel scene requests estimated at 4 credits each → 2 succeed, 3 get 402.

## Acceptance Criteria
- A workspace is never charged more credits than it held when the call started.
- Ledger totals still match the Admin dashboard.

## Comments
- 2026-11-30: Migration `20261130000003_credit_reservations.sql` adds `credit_reservations` (RLS: members select only) and two security-definer RPCs, `reserve_credits` and `settle_reservation` (revoked from public/anon; added to the guardrails test). Reservations count while unsettled and younger than 10 minutes. `settle_reservation` writes the same ledger shape as `settle_usage_credits` (plus `reservation_id`, `reserved_credits`); 0 credits just releases the hold with no ledger row. An overrun above the reservation is charged only from credits no other in-flight reservation holds (clamped, flagged in metadata).
- Estimates in `ai-usage-pricing.ts`: `CLOUD_TEXT_CALL_TOKEN_CEILING` (20k in / 8k out) priced per model; the copy/planning reservation is the max over the Gemini and OpenAI fallback models (26 cr at defaults). Scenes reserve `estimateSceneCredits(count, provider)`. `PROVIDER_UNIT_COSTS` moved here (re-exported from the adapter) so client components can use it.
- `generateScenesForProduct`, `executeDirectApiJob` and `planScenePromptsViaCloudApi` now reserve → call → settle; any failure before the save releases at 0. Copy and planning settle after the save, so the ticket 01 `admin_adjust_credits` refund is gone (no refund path is needed). `enqueueCopywritingJob` reserves before inserting the job, so an empty wallet still creates no job; `executeDirectApiJob` takes `{ reservationId }` (the `skipTrialCheck`/`serviceDb` options are removed). `ensurePositiveCreditBalance` is replaced by `reserveCloudTextCallCredits`. Insufficient credits still map to `InsufficientCreditsError` → the existing 402 body.
- Deviation: a settlement failure after a successful save is logged and the saved job/pack is returned; the hold lapses after 10 minutes (not charged). Behaviour change: Cloud copy/planning now needs the full ceiling (26 cr) on hand, not just > 0.
- UI: catalog selection bar (`N selected · ~X cr`) and Scene Studio Generate/Regenerate/Generate All labels use the shared estimates instead of hard-coded 17/4.
- Tests: `tests/integration/scene-generation-service.test.ts` (10 credits, 5 parallel 4-credit scenes → 2 succeed, 3 × 402), `tests/integration/credit-wallet.test.ts` (reservation RPCs), `tests/unit/cloud-metering.test.ts`, `tests/unit/scene-prompt-metering.test.ts`, `tests/unit/ai-usage-pricing.test.ts`. `tests/integration/api-routes.test.ts` has 2 failures that also fail on the base branch (ingest 500).

## Review fixes (Wave 1)
- `settle_reservation` is now service_role only (`20261130000004_wave1_review_fixes.sql`: revoked from `authenticated`, plus an in-function role check). A member could read a reservation id and release it at 0 while a Cloud call ran, so the server's later settle failed and the call was never charged. The server settles through `getCreditSettlementDb()` (service-role client, `src/lib/supabase/service-role.ts`; test seam `setCreditSettlementDbForTesting`). `releaseReservation(id)` no longer takes a db.
- `reserve_credits` stays callable by members: a hold only blocks their own workspace's credits and lapses after 10 minutes. Reservations now record `operator_id` (default `auth.uid()`), so the ledger row keeps the Operator even though the server settles as service_role.
- A settle that finds the reservation released at 0 still charges (ledger metadata `late_settle: true`). Only a reservation that was already charged is refused (`reservation already settled`), so it can't be charged twice. A second release is a no-op. New column `settled_credits` tells released and charged apart.
- Scene generation saves the variants first and then settles. Any failure before the save releases at 0. A settlement failure is logged and the saved scenes are returned (same as the copy path).
- `POST /jobs` Cloud failures: 422 validation messages are returned as they are. For 502/500 the response returns a safe message (also in `job.error` in the response) and logs the raw text. `CloudCopyJobFailedError` is also matched by name. The stored `jobs.error` is unchanged.
- Client estimates no longer read server-only env vars: the catalog gets `cloudCreditsPerProduct`, computed on the server from the active shop's effective scene slots. Scene Studio gets the server's `creditsPerUsd` (`estimateSceneCredits`/`usdToCredits` take it as an optional argument). The ceiling values didn't change.
- Tests: `tests/integration/credit-wallet.test.ts` (member can't settle/release; late settle after release charges; no double charge), `tests/integration/scene-generation-service.test.ts` (settle failure keeps scenes), `tests/unit/jobs-route-cloud-failure.test.ts`, `tests/unit/ai-usage-pricing.test.ts`, guardrails for `complete_scene_prompt_job` and `settle_reservation` service_role only.