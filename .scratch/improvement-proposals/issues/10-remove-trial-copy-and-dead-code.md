# 10: Remove stale "trial quota" copy and dead trial code

**Parent Spec:** [Improvement Proposals](../proposals.md) (P15)
**Blocked by:** none
**Status:** `resolved`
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

## Comments
- Settings copy now uses `GLOSSARY.md` terms. The header reads "Manage your Discord profile, Credit Wallet, AI execution mode, …". The worker tutorial step reads "…instead of using cloud credits from your Credit Wallet."
- `consumeWorkspaceTrialQuota` had no callers. A repo-wide grep, including `tests/`, `extension/` and e2e, found none, so I deleted it.
- `TrialQuotaExceededError` was only thrown inside `consumeWorkspaceTrialQuota`, so nothing throws it now. I took the **delete** path. I removed the class (`src/services/errors.ts`), its `toHttpError` mapping (`src/lib/http-errors.ts`), its case in `tests/unit/http-errors.test.ts`, and the `TRIAL_QUOTA_EXCEEDED` check in the pane. The pane banner stays: it still shows on 402 / `INSUFFICIENT_CREDITS`. Its state is renamed to `creditsExhaustedBanner`, and its dismiss label is now "Dismiss credits notice".
- Also removed: the unused optional `trial_listings_used` / `trial_listings_limit` fields on the `Workspace` interface (`src/services/workspace-service.ts`). Also reworded the "Cloud Trial copywriting" doc comment in `src/lib/feature-flags.ts`.
- Remaining `trial` hits in `src`, all intentional:
  - `src/lib/database.types.ts`: `trial_listings_limit`, `trial_listings_used`, `consume_workspace_trial_listing`, `trial_limit`. This file is generated from the live schema. The DB columns and RPC stay until the separate drop ticket.
  - Outside `src`: `tests/integration/credit-wallet.test.ts:162` has `reason: "Starter trial grant"`. That is free-text test data for a Credit Grant reason, not trial code.
- Verified: `pnpm typecheck` is clean and `tests/unit/http-errors.test.ts` passes. The pre-commit hook ran lint, typecheck, extension:check and the full unit suite.
