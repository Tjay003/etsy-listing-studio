# 07: Show whether a worker is online, and nudge when jobs sit queued

**Parent Spec:** [Improvement Proposals](../proposals.md) (P02)
**Blocked by:** none
**Status:** `resolved`
**Estimated Effort:** Medium

## Problem
`cli_queue` is the default $0 mode. When no worker is running, jobs sit at "Queued" with no hint why. The Copywriter flow modal only says "waiting for worker to claim" (`src/components/studio/copywriter-flow-modal.tsx:667`), and Catalog shows `Queue 1/1` with no explanation.

The data is already there for token workers: `src/services/worker-token-service.ts:130` writes `last_used_at` on every worker call, and the worker polls every 5 s. Today it only shows in the Settings token list.

## What to do
1. Service: `getWorkerPresence(db, workspaceId)` returns `{ state: "online" | "not_seen", lastSeenAt }`. Online means a non-revoked token for the workspace has `last_used_at` within the last 30 s.
2. The direct-DB worker (`pnpm jobs:worker` without `--token`) never touches tokens, so it can't be seen. Do not add a migration for it in this ticket. The UI must word "not seen" so it is not wrong for those users (see step 4).
3. Expose it from an existing workspace route, or add a small `GET /api/workspaces/[workspaceId]/worker-presence`. Auth the same way as the jobs route.
4. UI:
   - A small badge next to the Catalog Queue button and in the Copywriter flow modal: "Worker online" or "No worker seen". Only show it in `cli_queue` mode.
   - When a job has been `queued` for 60 s and the state is `not_seen`, show a nudge: "No worker has picked this up. Start one with `pnpm jobs:worker` or download it in Settings." Link to the Settings worker section. Add "If a local DB worker is running, it will still pick this up."
   - Poll presence only while there are queued jobs, on the existing job poll, not a new timer.
5. Use existing tokens and badge styles (`ui-color-guard`).

## Files
- `src/services/worker-token-service.ts` (or a new `worker-presence-service.ts`)
- an API route
- `src/app/(app)/catalog/catalog-client.tsx`
- `src/components/studio/copywriter-flow-modal.tsx`

## Test first
- Unit: presence is `online` at 10 s, `not_seen` at 31 s, and `not_seen` when the only recent token is revoked.
- Integration (local Supabase): a token used via `touchWorkerToken` shows online for that workspace only, not another workspace.

## Acceptance Criteria
- With `pnpm jobs:worker --api-url ... --token ...` running, the badge reads "Worker online" within 10 s. Stop it, and it reads "No worker seen" within 40 s.
- A job queued for 60 s with no worker seen shows the nudge.

## Comments
**What changed**
- `src/lib/worker-presence.ts`: pure `resolveWorkerPresence(tokens, now)` (online = a non-revoked token with `last_used_at` in the last 30 s) and `isQueuedWithoutWorker(job, presence, now)` (queued for 60 s and `not_seen`).
- `src/services/worker-token-service.ts`: `getWorkerPresence(db, workspaceId)` reads live tokens for the workspace (RLS-scoped client) and resolves presence. No migration: `last_used_at` already exists and `verifyWorkerToken` writes it (the ticket's `touchWorkerToken` is that call).
- New `GET /api/workspaces/[workspaceId]/worker-presence`, authed with `getApiAuthContext` like the jobs route.
- `src/hooks/use-worker-presence.ts`: no timer of its own; refreshes when its `pollKey` changes (the job-poll result while jobs are queued), throttled to one fetch per 4 s.
- `src/components/studio/worker-presence-badge.tsx`: "Worker online" / "No worker seen" badge (ok/warn tokens) and the nudge, which links to `/settings#worker-tokens` and says a local DB worker will still pick the job up.
- Catalog: badge next to the Queue button, nudge under the header. Copywriter flow modal: badge next to the CLI Queue chip, nudge above the progress summary. Both only in `cli_queue` mode.
- Settings: the Local Worker Tokens section got `id="worker-tokens"` for the link.

**Verification**
- `tests/unit/worker-presence.test.ts` (red first): online at 10 s, `not_seen` at 31 s, revoked token ignored, nudge at 60 s, service query and route (200 + 401).
- `tests/integration/worker-presence.test.ts` written (token verified via `verifyWorkerToken` shows online for its workspace only) but not run: the local Supabase stack for this repo was not running in this session.
- `tsc --noEmit`, eslint on changed files, ui-color-guard and tailwind-classes tests pass. Acceptance timing (badge within 10 s / 40 s) not checked against a live worker.
