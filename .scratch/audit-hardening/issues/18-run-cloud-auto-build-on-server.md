# 18: Run Cloud Auto-Build on the server

**Parent Spec:** [Audit Hardening](../spec.md)
**Status:** `needs-triage`
**Blocked by:** 05, 16
**Audit ref:** M3
**Estimated Effort:** High

## Problem
`runCloudAutoBuildForProduct` (`src/lib/cloud-auto-build.ts`) runs in the browser: copy → scene prompts → 2 parallel image renders. Closing or reloading the tab mid-run leaves copy done but scenes half-made, with no record of what was planned. The total `creditsDeducted` is estimated client-side from the requested provider instead of read from the ledger.

## Decision needed (triage)
Pick one before building:
- **A. Server job chain (recommended):** a new `auto_build` job kind. `POST .../auto-build` creates a parent job; each step runs as its own request-sized job (copy, prompts, one job per scene) driven by Vercel Queues / a cron worker / Supabase `pg_cron` + edge function. The UI polls the parent job.
- **B. Resumable client run:** persist the plan (pack id, remaining prompts) on the parent job so reopening the Studio resumes it. Cheaper, still needs the tab open.

## What to do (option A)
1. Migration: `jobs.parent_job_id`, `auto_build` kind.
2. Step runners reuse `executeDirectApiJob`, `planScenePromptsViaCloudApi`, `generateScenesForProduct` with credit reservations (ticket 05).
3. Progress on the parent: `step`, `completed_images`, `total_images`, `credits_settled`.
4. Studio and Catalog read progress from the parent job; closing the tab does not stop it.

## Acceptance Criteria
- Closing the tab during Auto-Build does not stop or corrupt it.
- Reported credits equal the sum of the ledger rows for that run.
