# 15 – Diagnose the flaky atomic job completion integration test

**Parent Spec:** ../proposals.md (seen during earlier verification runs; not a numbered proposal)
**Blocked by:** none
**Status:** resolved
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

## Comments

**2026-12-15: not a race. The local stack stalled, and the test had no way to say so.**

- Only one failure is on record (2026-12-13, full suite, dev server also running): `completing one job twice in parallel` hit vitest's 30 s limit with no assertion or database error. It passed on the next run.
- Not reproduced: 45 of 45 runs of the file alone and 3 of 3 full-suite runs (872 tests) passed. A request tracer saw nothing slower than 1.5 s in the full runs.
- A race would look different. With the job row locked from another session, `completeJob` fails after 8.0 s with `canceling statement due to statement timeout`, because signed-in requests have an 8 s limit in Postgres. With the API container paused, the same call hangs silently, like the recorded failure.
- What stalled the stack that day is not known. Low memory is likely: the dev server was stopped for it the same day.
- Change: test clients (`tests/helpers/operators.ts`) stop waiting after 10 s and print `Local Supabase stalled: no answer in 10 s from <path>`. No product code changed. If this test fails again without that line, treat it as a real bug.
