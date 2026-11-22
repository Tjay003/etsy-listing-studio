# 04 - Remote HTTP `cli_queue` Worker & Scoped Workspace Tokens

Status: resolved

## Goal
Let users run their own local `claude` or `agy` subscription against the hosted cloud web app **without** ever giving them `SUPABASE_SERVICE_ROLE_KEY`, by authenticating `src/cli/worker.ts` over HTTPS with a scoped Workspace Worker Token (`els_wk_...`).

## Tasks
1. Add migration `supabase/migrations/20261122000005_workspace_worker_tokens.sql`:
   - Create `public.workspace_worker_tokens` (`id uuid`, `workspace_id uuid`, `label text`, `token_hash text unique`, `last_used_at timestamptz`, `revoked_at timestamptz`, `created_at timestamptz`).
   - RLS: workspace owner can select/insert/update (`revoked_at`) for their workspace.
2. Extend `src/lib/api-auth.ts` (`getApiAuthContext`) to recognize `Authorization: Bearer els_wk_...`, hash with SHA-256, look up active `workspace_worker_tokens`, verify `workspace_id === expectedWorkspaceId`, and return a scoped server client for job endpoints.
3. Add HTTP worker endpoints if missing (e.g., `POST /api/workspaces/[workspaceId]/jobs/claim-next`, `GET /api/workspaces/[workspaceId]/jobs/[jobId]/context`, `POST /api/workspaces/[workspaceId]/jobs/[jobId]/fail`, and `scene.prompts` completion support).
4. Add `--api-url <url>` and `--token <els_wk_...>` flags to `src/cli/worker.ts` so it can poll the hosted Next.js API over HTTPS, download the Sharp contact sheet, execute `agy -p` / `claude -p` locally, and stream logs/results back.

## Acceptance Criteria
- A user with an `els_wk_...` token can only claim/update jobs in their own `workspace_id`.
- `src/cli/worker.ts` passes existing tests and adds HTTP transport tests.
- Zero `SUPABASE_SERVICE_ROLE_KEY` is needed on the user's machine.

## Answer
- Added `supabase/migrations/20261122000005_workspace_worker_tokens.sql` creating `public.workspace_worker_tokens` with `public.is_workspace_owner(workspace_id)` RLS.
- Created `src/services/worker-token-service.ts` (`WORKER_TOKEN_PREFIX`, `hashWorkerToken`, `generateWorkerToken`, `createWorkerToken`, `listWorkerTokens`, `revokeWorkerToken`, `verifyWorkerToken`).
- Extended `src/lib/api-auth.ts` to authenticate `Bearer els_wk_...` tokens via `verifyWorkerToken` and return a workspace-scoped server client.
- Added HTTP worker endpoints: `POST /api/workspaces/[workspaceId]/jobs/claim-next`, `GET /api/workspaces/[workspaceId]/jobs/[jobId]/context`, `POST /api/workspaces/[workspaceId]/jobs/[jobId]/fail`, and updated `POST /api/workspaces/[workspaceId]/jobs/[jobId]/complete` (including `scene.prompts` support) and `progress`.
- Extended `src/cli/worker.ts` with `--api-url` / `--token` (`ELS_API_URL` / `ELS_WORKER_TOKEN`) and `runHttpWorker` so remote workers run without `SUPABASE_SERVICE_ROLE_KEY`.
- Added unit tests in `tests/unit/worker-token-and-http.test.ts`.
