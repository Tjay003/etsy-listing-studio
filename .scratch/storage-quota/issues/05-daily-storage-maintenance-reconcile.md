# 05: Daily storage maintenance job: reconcile usage counters

**Parent Spec:** [Storage Quota](../spec.md) (P22; decisions 11, 12)
**Blocked by:** 03
**Status:** `ready-for-agent`
**Labels:** `storage`, `cron`, `ops`
**Estimated Effort:** Medium (2–3 h)

## Problem
The counters from 01/03 drift, and they start at 0:
- Raw photo keys can be overwritten (`<sortIndex>_<filename>`, `src/services/ingest-service.ts:629`).
- Best-effort deletes can fail.
- Deleting a Shop Profile or Workspace cascades rows away but leaves objects.
- Objects uploaded before the counter existed are not counted.

The repo has no scheduler: no `vercel.json`, no `pg_cron`/`pg_net` migration, no scheduled GitHub workflow. Ticket 06 also needs a daily run.

## What to do
1. **Storage seam.** Add `list(prefix): AsyncIterable<{ key: string; size: number }>` (or a `Promise<…[]>` that pages internally) to `StorageService`:
   - S3: `ListObjectsV2Command` with `Prefix`, following `ContinuationToken`.
   - LocalDisk: walk the directory under `resolveLocalStoragePath(root, prefix)`, skipping `.contenttype` sidecars.
   - Memory: filter keys with `startsWith(prefix)`.
   - `QuotaGuardedStorageService` passes it through.
   - Replace the `TODO(05)` in `src/services/storage-delete.ts` with the no-`keys` mode: list `productPrefix`, then re-check every listed key with `isKeyInProductPrefix` before deleting.
2. **`reconcileStorageUsage(storage, db, { dryRun })`** in `src/services/storage-quota-service.ts`:
   - One `list("workspaces/")` pass. Group by the uuid in `workspaces/<uuid>/`; count other keys as `unattributed`.
   - Unless dry run, upsert absolute `bytes_used`, `object_count` and `reconciled_at = now()` for every Workspace in the listing. Set 0 for counter rows whose Workspace had no objects.
   - Return `{ workspaces: n, totalBytes, totalObjects, unattributedBytes, changed: [{ workspaceId, before, after }] }`.
   - Log one line: `[storage-reconcile] workspaces=<n> bytes=<b> objects=<o> unattributed=<u> changed=<c> dryRun=<bool>`.
3. **Cron route** `src/app/api/cron/storage-maintenance/route.ts`:
   - `export const runtime = "nodejs"; export const maxDuration = 300;`, and `GET` only.
   - Auth via new `src/lib/cron-auth.ts` `assertCronRequest(request)`. Compare against `Bearer ${process.env.CRON_SECRET}` using `crypto.timingSafeEqual` on equal-length buffers. If `CRON_SECRET` is unset or the header is wrong, return 401 and do no work.
   - `?dryRun=1` → `dryRun: true`.
   - Runs `reconcileStorageUsage` with `getStorageService()` and `createServiceRoleClient()`. Ticket 06 adds the Trash purge **before** the reconcile.
   - Returns JSON `{ ok: true, dryRun, reconcile }`.
4. **New `vercel.json`:**
   ```json
   {
     "$schema": "https://openapi.vercel.sh/vercel.json",
     "crons": [{ "path": "/api/cron/storage-maintenance", "schedule": "0 3 * * *" }]
   }
   ```
   Before merging, check that the Vercel project accepts `crons`. Vercel's docs now describe migrating to a `schedules` key. If the deploy warns, use `"schedules": { "storage-maintenance": { "schedule": "0 3 * * *", "path": "/api/cron/storage-maintenance", "requestMethod": "GET" } }` instead (spec, Open question 1).
5. Write the deploy steps in this ticket's `## Comments` for the owner (not in `MEMORY.md`, which is outside this effort):
   - Set `CRON_SECRET` (16+ random chars) in Vercel Production.
   - After the deploy that includes 03, run `curl -H "Authorization: Bearer $CRON_SECRET" "https://<prod>/api/cron/storage-maintenance?dryRun=1"`, then the same without `dryRun`.

## Files
- `src/services/storage-service.ts` (`list`)
- `src/services/storage-quota-service.ts` (`reconcileStorageUsage`, guard `list` passthrough)
- `src/services/storage-delete.ts` (prefix-listing mode)
- new `src/lib/cron-auth.ts`
- new `src/app/api/cron/storage-maintenance/route.ts`
- new `vercel.json`
- new `tests/unit/storage-reconcile.test.ts`, new `tests/unit/cron-route.test.ts`, `tests/unit/storage-delete.test.ts`, `tests/unit/storage-service.test.ts`, `tests/unit/local-disk-storage.test.ts`

## Test first (red first)
- `tests/unit/storage-service.test.ts`:
  - A fake `s3Client` returns two pages (`IsTruncated` + `NextContinuationToken`). `list` yields both pages and sends `Prefix`.
  - LocalDisk `list` skips `.contenttype` files and never escapes the root.
- `tests/unit/storage-reconcile.test.ts` (Memory storage + mocked Db or `MemoryStorageUsageStore`):
  - Objects in Workspaces A and B and one `misc/x` key → A and B get exact sums, unattributed is counted, and a stale counter for Workspace C with no objects goes to 0.
  - Dry run writes nothing and returns the diff.
- `tests/unit/storage-delete.test.ts`: prefix mode on Workspace A / product P1. Objects exist in P1, in a look-alike P10, and in Workspace B. Only the P1 keys are deleted. Dry run deletes none and logs.
- `tests/unit/cron-route.test.ts` (call `GET` directly with a `Request`):
  - No header → 401. Wrong secret → 401. `CRON_SECRET` unset → 401 even with a header. Each of these does no listing (spy).
  - Correct secret → 200 with `reconcile` in the body.
  - `?dryRun=1` → `dryRun: true` and no writes.

## Acceptance Criteria
- `GET /api/cron/storage-maintenance` without the secret returns 401 and does nothing.
- With the secret it fills `workspace_storage_usage` with real per-Workspace totals and logs one `[storage-reconcile]` line.
- `vercel.json` registers a daily run at 03:00 UTC.
- No code path deletes by a prefix shallower than `workspaces/<uuid>/products/<uuid>/`.
- `corepack pnpm check` passes.

## Comments

**2026-12-14, builder (branch `feat/sq04-05-storage-full-reconcile`, stacked on `feat/sq02-03-reset-cleanup-quota`).** Built as written. Owner deploy steps:

1. `npx supabase db push` (ticket 01) if not done yet.
2. In Vercel → Project → Settings → Environment Variables (Production), set `CRON_SECRET` to 16+ random chars (e.g. `openssl rand -hex 24`). Optional: `WORKSPACE_STORAGE_QUOTA_BYTES` (defaults to 2 GB), `STORAGE_DELETE_DRY_RUN=true` for a cautious first week.
3. Deploy 03 + 05 together. Check the deploy log and Vercel → Settings → Cron Jobs: it should list `/api/cron/storage-maintenance` at `0 3 * * *`. If Vercel warns or rejects `crons`, switch `vercel.json` to `"schedules": { "storage-maintenance": { "schedule": "0 3 * * *", "path": "/api/cron/storage-maintenance", "requestMethod": "GET" } }` (spec Open question 1).
4. Right after that deploy, fill the counters by hand (until then every counter is 0 and the gate allows everything):
   - `curl -H "Authorization: Bearer $CRON_SECRET" "https://<prod>/api/cron/storage-maintenance?dryRun=1"`: check `reconcile.totalBytes`, `unattributedBytes`, `orphanedBytes` and `changed`.
   - The same without `?dryRun=1`. Vercel logs show one `[storage-reconcile] …` line.

Notes: the reconcile lists the whole bucket once (`list("")`) so `unattributed` covers keys outside `workspaces/`. Objects under a `workspaces/<uuid>/` whose Workspace row is gone are reported as `orphanedBytes` (no counter row can exist for them; spec Resolved 2 parks deleting them).
