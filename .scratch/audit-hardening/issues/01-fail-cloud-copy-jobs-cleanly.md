# 01: Fail Cloud copy jobs cleanly and validate before charging

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `ready-for-agent`
**Audit ref:** H1
**Estimated Effort:** Low

## Problem
`executeDirectApiJob` (`src/services/copywriting-service.ts`) has no error handling. If the Gemini/OpenAI call throws, or `completeJob` rejects the draft, the job is left in `processing` forever and the Studio spinner never stops. Validation runs *after* `settleUsageCredits`, so a rejected draft still costs credits.

## What to do
1. Wrap the body of `executeDirectApiJob` in `try/catch`. On any error call `failJob(db, jobId, <short message>)`, then rethrow so the route still returns an error.
2. Split `completeJob` so validation (`validateCopywritingDraft` + blocking warnings) can run on its own. Order becomes: generate → validate → settle credits → save draft + complete job.
3. If saving the draft fails after settlement, write a `credit_refund` ledger entry for the settled amount (service-role RPC, reason `auto_refund_failed_job`).
4. `POST /jobs` returns the failed job (`status: "failed"`, `error`) with HTTP 502 for provider errors and 422 for validation failures, so the UI can show the reason.

## Files
- `src/services/copywriting-service.ts`
- `src/app/api/workspaces/[workspaceId]/jobs/route.ts`

## Test first
- Unit: provider mock throws → job row ends `failed`, no ledger row.
- Unit: provider returns a draft with a 200-char title → job `failed`, no credits settled.

## Acceptance Criteria
- No code path leaves a Cloud copy job in `processing` after the request ends.
- Credits are only settled for drafts that pass validation and are saved.
