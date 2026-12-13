# 15 – Diagnose the flaky atomic job completion integration test

**Parent Spec:** ../proposals.md (seen during earlier verification runs; not a numbered proposal)
**Blocked by:** none
**Status:** needs-triage
**Labels:** bug
**Estimated Effort:** S–M

## Problem
`tests/integration/atomic-job-completion.test.ts` sometimes fails and passes on rerun against local Supabase. A flaky test either hides a real race in job completion (`complete_job` / credit charging) or trains everyone to ignore red runs. Both are bad for a path that moves credits.

## What to do
- Run the file in a loop (e.g. 20×) against local Supabase and record each failure message and assertion.
- Decide: is it test setup (shared rows, ordering, timing, leftover data from other files) or a real race in the completion RPC?
- If it is a real race, write it up as a bug with a reproduction before fixing. If it is test isolation, fix the test.

## Acceptance Criteria
- 20 consecutive passes locally.
- A `## Comments` note naming the root cause.
