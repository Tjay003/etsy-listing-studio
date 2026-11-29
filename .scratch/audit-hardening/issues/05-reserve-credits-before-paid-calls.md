# 05: Reserve credits before paid AI calls

**Parent Spec:** [Audit Hardening](../spec.md)
**Status:** `ready-for-agent`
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
