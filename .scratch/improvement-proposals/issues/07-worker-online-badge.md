# 07: Show whether a worker is online, and nudge when jobs sit queued

**Parent Spec:** [Improvement Proposals](../proposals.md) (P02)
**Blocked by:** none
**Status:** `ready-for-agent`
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
