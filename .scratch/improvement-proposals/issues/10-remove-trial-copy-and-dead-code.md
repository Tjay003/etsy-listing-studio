# 10: Remove stale "trial quota" copy and dead trial code

**Parent Spec:** [Improvement Proposals](../proposals.md) (P15)
**Blocked by:** none
**Status:** `ready-for-agent`
**Estimated Effort:** Low
**Conflict note:** touches `copywriter-pane.tsx`; do not build in parallel with 04, 08, 09.

## Problem
ADR-0004 retired the cloud trial counter in favor of the Credit Wallet, but trial wording and code remain:
- `src/app/(app)/settings/settings-client.tsx:208`: "Manage your Discord profile, cloud trial quota, …"
- `settings-client.tsx:755` area: "cloud trial credits"
- `consumeWorkspaceTrialQuota` (`src/services/copywriting-service.ts:102`) has no callers.
- `TRIAL_QUOTA_EXCEEDED` is still mapped in `src/lib/http-errors.ts:51`, defined in `src/services/errors.ts:19`, and used as a banner state in `src/components/studio/copywriter-pane.tsx:336` and `:866` ("Dismiss trial quota notice").

## What to do
1. Settings: rewrite the two texts in terms of credits ("credit wallet", "cloud credits"). Use `GLOSSARY.md` terms.
2. Delete `consumeWorkspaceTrialQuota` after confirming with grep that nothing calls it (including `tests/`).
3. Find what throws the `TRIAL_QUOTA_EXCEEDED` error class today. If nothing throws it, delete the class, the `http-errors` mapping and the pane's banner branch. If something still throws it, rename the pane state to the credit meaning (for example `creditsExhausted`) and leave the error code alone. Record which in Comments.
4. Leave DB columns, RPCs and migrations alone. Dropping them is a separate ticket.

## Files
- `src/app/(app)/settings/settings-client.tsx`
- `src/services/copywriting-service.ts`
- `src/services/errors.ts`, `src/lib/http-errors.ts`
- `src/components/studio/copywriter-pane.tsx`

## Test first
- Remove or update tests that cover the deleted code. `pnpm typecheck` and `pnpm test:unit` must pass.
- `grep -rni "trial" src` afterwards: every remaining hit is intentional, and you list them in Comments.

## Acceptance Criteria
- No user-facing text mentions a trial.
- No unused trial code remains in `src/`.
