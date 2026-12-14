# 07: Show storage used per Workspace in /admin

**Parent Spec:** [Storage Quota](../spec.md) (P22; user story 6)
**Blocked by:** 01 (reads `workspace_storage_usage`; numbers are only real after 05's first reconcile has run in that environment)
**Status:** `done` (branch `feat/sq07-admin-storage`)
**Labels:** `admin`, `ui`, `storage`
**Estimated Effort:** Low (1–2 h)

## Problem
The Platform Admin can see credits and spend per Workspace in `/admin`, but not storage. There is no way to see who is close to 2 GB or how full the bucket is.

## What to do
1. `src/services/admin-credits-service.ts`:
   - `AdminWorkspaceRow` (`:19-31`): add `storageBytesUsed: number`, `storageObjectCount: number`, `storageReconciledAt: string | null`.
   - `listAdminWorkspaces` (`:79-182`): add one more query to the existing `Promise.all`, `serviceDb.from("workspace_storage_usage").select("workspace_id, bytes_used, object_count, reconciled_at")`, and map by Workspace (missing row → 0 / null).
   - `AdminSummary` (`:11-17`): add `bucketBytesUsed`, `bucketObjectCount`, `bucketMaxBytes`, `bucketMaxObjects`, `workspaceQuotaBytes`, `storageReconciledAt` (latest across rows). `getAdminSummary` gets the totals by summing the same table. The limits come from `getWorkspaceQuotaBytes()` / `getBucketLimits()` (from 03 if merged; otherwise read the same env vars with the same defaults in a tiny shared helper, and note it in Comments).
   - BigInt columns may come back as strings from PostgREST. Coerce with `Number()`.
2. `src/app/(app)/admin/admin-dashboard-client.tsx`:
   - Table (`:276-286`): add a `Storage` column after `Credits`, right-aligned. It shows `formatStorage(bytes)` / `2 GB` (e.g. `1.2 / 2 GB`) with a percentage. At 90% or more, use `text-warn-fg`; at 100%, `text-danger-fg` (status tokens only). Update the empty-row `colSpan={7}` (`:291`) to 8.
   - Summary cards (`<section … md:grid-cols-3>` `:200`): add a card `Bucket Storage`:
     - `X.X GB / 8 GB` and `N / 25,000 objects`.
     - A `role="progressbar"` with `aria-label="Bucket storage used"`, matching the existing budget bar.
     - `Last reconciled <relative time>`, or `Not reconciled yet` when null.
     - Make the grid `md:grid-cols-2 xl:grid-cols-4` so cards don't overlap.
   - Reuse `formatStorage` from `src/lib/storage-format.ts` (03) if present; otherwise add it there.
3. Operators never see this page: `/admin` already redirects non-admins (`page.tsx:16-19`), and `/api/admin/*` uses `requirePlatformAdmin`.

## Files
- `src/services/admin-credits-service.ts`
- `src/app/(app)/admin/admin-dashboard-client.tsx`
- `src/lib/storage-format.ts` (if not already from 03)
- `tests/unit/admin-auth-and-routes.test.ts` and/or new `tests/integration/admin-storage.test.ts`
- `.claude/skills/verify-etsy-studio/scripts/journeys/admin-credit-grant.mjs` (one extra `fact`)

## Test first (red first)
- Integration `tests/integration/admin-storage.test.ts` (**local Supabase**, `adminClient()`):
  - Two Operators' Workspaces. Upsert usage rows (1.5 GB, 0).
  - `listAdminWorkspaces` returns those bytes per Workspace, and 0 for a Workspace with no row.
  - `getAdminSummary` returns the sum and the limits.
- Unit: `GET /api/admin/workspaces` as a non-admin is still 403 (existing test). The JSON for an admin includes `storageBytesUsed`.
- Unit: `formatStorage(1.5 * 1024 ** 3)` → `"1.5 GB"`; `formatStorage(300 * 1024 ** 2)` → `"0.3 GB"` (one unit everywhere, GB with one decimal).

## Acceptance Criteria
- `/admin` shows a Storage value for every Workspace and a Bucket Storage card with bytes, objects, a progress bar and the last reconcile time.
- Workspaces at 90% or more stand out using status tokens only (`ui-color-guard` passes).
- No Operator-facing page or API exposes other Workspaces' storage.

## Verify (UI)
Extend `admin-credit-grant` (runs as `ADMIN_EMAIL`):
- Before navigating, upsert the verify Operator's `workspace_storage_usage` to `1.5 * 1024 ** 3`.
- On `/admin`, the Operator's row shows `1.5 / 2 GB`, and the card `Bucket Storage` is visible. `fact("admin storage column", true)`.
- `shot("admin-storage")`. Restore the row afterwards.

## Comments
- 2026-12-14 (builder): 03 was not merged, so the limits come from a new tiny helper `src/lib/storage-limits.ts` (`getWorkspaceQuotaBytes()`, `getBucketLimits()`; same env vars and defaults as `S3StorageService`). Ticket 03 should reuse it rather than add a second copy. `src/lib/storage-format.ts` added here (`formatStorage`, `formatGb`, `storagePercent`). Storage usage is read in pages of 1000 (PostgREST `max_rows`), so the bucket sum stays correct past 1000 Workspaces.
