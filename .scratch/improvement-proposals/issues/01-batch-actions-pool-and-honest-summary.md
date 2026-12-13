# 01: Run Catalog batch actions a few at a time and report failures

**Parent Spec:** [Improvement Proposals](../proposals.md) (P21)
**Blocked by:** none
**Status:** `resolved`
**Estimated Effort:** Low

## Problem
Catalog's batch actions send one `POST /jobs` per selected product, all at once:
- Batch Generate: `src/app/(app)/catalog/catalog-client.tsx:1032` (`Promise.allSettled` over every target).
- Copy + I2I: `catalog-client.tsx:1086`.

The toast is always `tone: "ok"`, even when 0 requests succeed, and it never says why any failed. In `direct_api` workspaces each POST runs the cloud call inside the request (`src/services/copywriting-service.ts`), so 50 selected products means 50 parallel functions, each running up to 240 s. That invites provider 429s and timeouts.

## What to do
1. Add a small helper, for example `src/lib/run-pool.ts`: `runPool(items, limit, worker)`. It runs at most `limit` tasks at once and returns settled results in input order. No new dependency.
2. Use it with a limit of 3 in both batch actions.
3. For each failed request, read the JSON error (`{ error, code }`) when present. Group failures by message.
4. Summary toast:
   - All succeeded: `tone: "ok"`, "Queued copywriting for 12 products".
   - Some failed: warning tone, "12 queued, 3 failed: not enough credits (3)".
   - All failed: error tone, with the first grouped reason.
   Use the toast tones that already exist. Do not add colors (`ui-color-guard`).
5. Keep the current behavior after the toast: clear the selection, poll jobs, open the queue modal when at least one succeeded.

## Files
- `src/app/(app)/catalog/catalog-client.tsx`
- new `src/lib/run-pool.ts`

## Test first
- Unit `tests/unit/run-pool.test.ts`:
  - Never more than `limit` tasks run at once (count active tasks inside the worker).
  - Results keep input order.
  - One rejection does not stop the others.
- Unit for the summary text builder (pull it out as a pure function): all ok, mixed, all failed, grouped reasons.

## Acceptance Criteria
- Selecting 10 products sends at most 3 `POST /jobs` requests at a time (check in the browser network panel).
- A batch where some requests fail shows how many failed and why. It never shows a green "ok" toast when every request failed.

## Comments
- Added `src/lib/run-pool.ts` (`runPool(items, limit, worker)`, settled results in input order, no dependency) and `src/lib/batch-summary.ts` (`ensureOk` throws the API's `{ error }` message for a non-ok response; `summarizeBatch` builds the toast as a pure function).
- `src/app/(app)/catalog/catalog-client.tsx`: Batch Generate and Copy + I2I now run through `runPool` with `BATCH_CONCURRENCY = 3` (Copy + I2I pools its two requests per product as separate items, so at most 3 requests are in flight).
- Toast tones use the existing set: all ok → `ok`; some failed → `info` (there is no warning tone), title "12 queued, 3 failed", detail "not enough credits (3)" (reasons grouped, most common first); all failed → `error`, detail "N failed: <first grouped reason>". The reasons go in the toast detail line rather than the bold title so long messages stay readable. Selection clear, job poll and queue-modal-on-any-success are unchanged.
- Verified: `tests/unit/run-pool.test.ts` (12 tests: concurrency cap, order, rejection isolation, summary cases, `ensureOk`), red before the helpers existed; `pnpm typecheck` and eslint clean. Not checked in a browser network panel (no dev server in this lane).
