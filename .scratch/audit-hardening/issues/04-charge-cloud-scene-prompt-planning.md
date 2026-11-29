# 04: Charge credits for Cloud scene-prompt planning

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 06
**Status:** `resolved`
**Audit ref:** new (found while ticketing, 2026-11-30)
**Estimated Effort:** Low

## Problem
`planScenePromptsViaCloudApi` (`src/services/scene-prompt-service.ts`, used by `POST .../scene-prompts` with `mode: "cloud"` and by Cloud Auto-Build) calls Gemini/OpenAI with the platform key but never checks the Credit Wallet or records usage. Any signed-in Operator, even at 0 credits, can call it without limit, and the spend is invisible on `/admin`.

## What to do
1. Before the provider call, apply the same gate as Cloud copy (`ensurePositiveCreditBalance`; replaced by a reservation in ticket 05).
2. Read token usage from the provider response (Gemini `usageMetadata`, OpenAI `usage`) and compute cost with `calculateTokenUsdCost` / `usdToCredits` from `src/lib/ai-usage-pricing.ts`.
3. After the pack is saved, call `settleUsageCredits` with `actionType: "vision_copywriting"` and `metadata.kind = "scene_prompts"`.
4. Return `creditsDeducted` in the route response so Auto-Build can show it.

## Files
- `src/services/scene-prompt-service.ts`
- `src/app/api/workspaces/[workspaceId]/products/[productId]/scene-prompts/route.ts`

## Test first
- Unit: wallet at 0 → `402 INSUFFICIENT_CREDITS`, provider not called.
- Unit: success → one ledger row with the computed credits.

## Acceptance Criteria
- Every Cloud scene-prompt plan appears in `credit_ledger` and in the Admin spend totals.

## Comments
- 2026-11-30: `planScenePromptsViaCloudApi` calls `ensurePositiveCreditBalance` (now exported from copywriting-service) right after the product lookup, before the evidence sheet and provider call. Token usage is read from Gemini `usageMetadata` / OpenAI `usage`; after the pack is saved it calls `settleUsageCredits` (`vision_copywriting`, metadata `kind: scene_prompts`, `job_id`, `pack_id`, token counts). The route returns `creditsDeducted`. Extra: `src/lib/cloud-auto-build.ts` starts its credit total from the planning charge. Tests: `tests/unit/scene-prompt-metering.test.ts`. No refund if settlement succeeds but a later step fails: nothing runs after the settle.
