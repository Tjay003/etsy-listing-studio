# 02: Reclaim stale processing jobs with a lease

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Audit ref:** H2
**Estimated Effort:** Medium

## Problem
If the local worker crashes, loses network, or the laptop sleeps mid-job, the job stays `processing` forever. Nothing reclaims it, and the UI spins with no Retry.

## What to do
1. Treat `jobs.updated_at` as the heartbeat (worker progress posts already update it). A job is **stale** when `status = 'processing'` and `updated_at < now() - interval '15 minutes'` (the worker's CLI timeout is 10 min).
2. Migration: add `jobs.attempts int not null default 0` and RPC `reclaim_stale_jobs(p_workspace_id uuid)` (security definer, member or service_role) that:
   - re-queues stale worker jobs (`copywriting.*`, `scene.prompts`) when `attempts < 2` (incrementing `attempts`), otherwise marks them `failed` with `error = 'Worker stopped responding'`;
   - marks stale Cloud (`direct_api`) jobs `failed`.
3. Call it at the start of `claimNextJob` and `listJobs`.
4. Worker: send a heartbeat progress update at least every 2 minutes while the CLI runs.
5. UI (Studio copy pane, batch queue modal): show a `failed` job's error with a **Retry** button that enqueues a new job.

## Files
- `supabase/migrations/<new>_job_lease.sql`
- `src/services/copywriting-service.ts`, `src/cli/worker.ts`, `src/lib/standalone-worker-script.ts`
- `src/components/studio/copywriter-pane.tsx`, `src/components/studio/batch-queue-modal.tsx`
- `tests/unit/sql-security-guardrails.test.ts` (new function)

## Test first
- Integration: insert a `processing` job with `updated_at` 20 min ago → `claimNextJob` re-queues and claims it; after a second stale period it is `failed`.

## Acceptance Criteria
- No job stays `processing` longer than 15 minutes without a heartbeat.
- Operators can retry a failed job from the Studio and from the batch queue.

## Comments
- Migration `20261130000001_job_lease.sql`: `jobs.attempts`, `jobs.executor` (`worker` | `direct_api`), partial index on processing `updated_at`, and `reclaim_stale_jobs(p_workspace_id)` (definer, member or service_role; `null` = all workspaces, service_role only). Called from `claimNextJob`, `listJobs` and the single-job GET (the Studio polls that one, so it needed the lease too).
- Deviation: `attempts` counts claims (incremented in `claimNextJob`), not re-queues. A stale worker job is re-queued while `attempts < 2`, so it fails after the second stale period, matching the test-first scenario.
- Deviation: added `jobs.executor` (set at enqueue) because nothing else marks a job as Cloud (`forceDirectApi` can run Cloud in a CLI workspace). Stale `direct_api` jobs fail with "Cloud job stopped responding".
- Worker heartbeat every 60 s in `src/cli/worker.ts` and the standalone script. Retry buttons in the Studio copy pane and the batch queue modal (wired through `catalog-client.tsx`); `scene.prompts` retries post to the scene-prompts route.
- Tests: `tests/integration/job-lease.test.ts`, heartbeat test in `tests/cli-worker.test.ts`, guardrail in `tests/unit/sql-security-guardrails.test.ts`.
