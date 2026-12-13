# 03: Gate uploads on a 2 GB per-Workspace storage quota

**Parent Spec:** [Storage Quota](../spec.md) (P22; decisions 1, 2, 4–7)
**Blocked by:** 01
**Status:** `ready-for-agent`
**Labels:** `storage`, `api`, `quota`
**Estimated Effort:** High (about 3 h)

## Problem
The only upload gate is bucket-wide (`src/services/storage-service.ts:230-238`):
- One Workspace filling the bucket blocks every Operator.
- It throws a plain `Error`, so the Operator sees `500 Internal server error`.
- It lists the whole bucket every 5 minutes per instance and after every delete (`:149`, `:191-217`, `:283`).

Two flows also have side effects before the upload that would fail:
- Manual ingest inserts the product row first (`src/services/ingest-service.ts:517`), so a refused upload leaves an empty product.
- Cloud scene generation reserves credits and calls the paid provider (`src/services/scene-generation-service.ts:222`) before it saves.

## What to do
1. **Storage seam.** Add `stat(key): Promise<{ size: number } | null>` to `StorageService` and all three implementations:
   - Memory: the buffer length.
   - LocalDisk: `fs.stat`, null on ENOENT.
   - S3: `HeadObjectCommand`, null on 404/NotFound.
2. **New `src/services/storage-quota-service.ts`:**
   - Constants: `DEFAULT_WORKSPACE_QUOTA_BYTES = 2 * 1024 ** 3`. `getWorkspaceQuotaBytes()` reads `WORKSPACE_STORAGE_QUOTA_BYTES`. `getBucketLimits()` reads `R2_FREE_TIER_MAX_BYTES` / `R2_FREE_TIER_MAX_OBJECTS` with the existing defaults; move those constants here or export them from storage-service.
   - `workspaceIdFromKey(key)`: returns the uuid from `^workspaces/<uuid>/.+`. Otherwise it throws `ValidationError("Storage key must be inside a workspace")`.
   - `StorageUsageStore` interface: `tryAdd(ws, bytes, objects)`, `subtract(ws, bytes, objects)`, `get(ws)`.
     - `SupabaseStorageUsageStore(db)` calls the two RPCs from 01.
     - `MemoryStorageUsageStore` is for tests and has the same quota and bucket logic.
   - `getStorageUsageDb()` / `setStorageUsageDbForTesting()`: a lazily created `createServiceRoleClient()` (copy `getCreditSettlementDb`, `src/services/credit-wallet-service.ts:193-197`).
   - `QuotaGuardedStorageService implements StorageService` wraps an inner service:
     - `upload`: `tryAdd(ws, body.byteLength, 1)`. If not allowed, throw `StorageQuotaExceededError`. Otherwise `inner.upload`; on failure, `subtract` and rethrow.
     - `delete`: `inner.stat(key)` → `inner.delete(key)` → `subtract(ws, size ?? 0, size == null ? 0 : 1)`.
     - `download`, `getPublicUrl` and `stat` pass through.
   - `assertWorkspaceHasRoom(workspaceId, bytesEstimate)`: a read-only check through `store.get` plus quota. It throws the same error. Used for the pre-checks in step 5.
3. **Errors.**
   - `src/services/errors.ts`: add `StorageQuotaExceededError` with `name = "StorageQuotaExceededError"`, `usedBytes`, `quotaBytes`, `reason: "workspace_quota" | "bucket_ceiling"`.
   - Add a pure `formatStorageFullMessage(usedBytes, quotaBytes)`, e.g. in `src/lib/storage-format.ts`. GB means 1024³; used is shown with one decimal and the quota with none: `Storage full: 2.0 of 2 GB used. Empty Trash or delete old products`.
   - `src/lib/http-errors.ts` `toHttpError`:
     - `workspace_quota` → **507** `{ error: <message>, code: "STORAGE_FULL", trashUrl: "/catalog?status=trashed", usedBytes, quotaBytes }`.
     - `bucket_ceiling` → 507 `{ error: "Storage is temporarily full for all workspaces. Please try again later.", code: "STORAGE_BUCKET_FULL" }`.
4. **Wire it in** `createStorageService()` (`storage-service.ts:297-319`):
   - Wrap `S3StorageService` and `LocalDiskStorageService` in `QuotaGuardedStorageService(…, new SupabaseStorageUsageStore(getStorageUsageDb()))` when `SUPABASE_SERVICE_ROLE_KEY` is set. Otherwise log one `console.warn` and return the bare service.
   - Never wrap in `NODE_ENV=test`.
   - Remove `getBucketUsage`, `cachedUsage` and the bucket check from `S3StorageService.upload`, and the cache reset in `delete`. Keep the per-object 8 MB check.
5. **Pre-checks before side effects:**
   - `ingestManualProduct`: `assertWorkspaceHasRoom(workspaceId, sum of file sizes)` before the `source_products` insert (`ingest-service.ts:517`).
   - `generateScenesForProduct`: `assertWorkspaceHasRoom(workspaceId, count * 2 MB)` before `reserveCredits` (`scene-generation-service.ts:222`). 2 MB is the per-scene estimate; put it in a named constant.
   - In both, skip the pre-check when the active storage is not quota-guarded (tests). Expose e.g. `getStorageQuotaGuard(): QuotaGuard | null`.

## Files
- `src/services/storage-service.ts`
- new `src/services/storage-quota-service.ts`
- new `src/lib/storage-format.ts`
- `src/services/errors.ts`, `src/lib/http-errors.ts`
- `src/services/ingest-service.ts`, `src/services/scene-generation-service.ts`
- new `tests/unit/storage-quota.test.ts`; `tests/unit/storage-service.test.ts` (rewrite the bucket-guard test `:78-97`); `tests/unit/http-errors.test.ts`; `tests/unit/local-disk-storage.test.ts` (`stat`)
- new `tests/integration/storage-quota.test.ts`

## Test first (red first)
Unit `tests/unit/storage-quota.test.ts` (`MemoryStorageService` + `MemoryStorageUsageStore`):
- Quota 100 B: uploading 60 then 60 into Workspace A → the second throws `StorageQuotaExceededError` (`reason: "workspace_quota"`) and `inner.upload` is called only once. Workspace B can still upload 60 (one Workspace never blocks another).
- Bucket max 100 across A+B → `reason: "bucket_ceiling"`.
- Inner upload rejects → the counter is back to its previous value.
- Delete subtracts the object's real size. Deleting a missing key subtracts 0.
- Keys `products/x.jpg`, `workspaces/not-a-uuid/x`, `workspaces/<uuid>` (no trailing path) → `ValidationError`, nothing uploaded.
- `formatStorageFullMessage(2 * 1024 ** 3, 2 * 1024 ** 3)` → `"Storage full: 2.0 of 2 GB used. Empty Trash or delete old products"`. Also check 1.95 GB → `"2.0"` and 0 B → `"0.0"`.

Unit `tests/unit/storage-service.test.ts`:
- `S3StorageService.upload` with a fake `s3Client` records the commands it is sent. Assert that no `ListObjectsV2Command` is sent on upload.
- The per-object limit test still passes.
- `stat` returns null for a NotFound error.

Unit `tests/unit/http-errors.test.ts`: `StorageQuotaExceededError` → 507 with `code: "STORAGE_FULL"` and `trashUrl`. The `bucket_ceiling` reason → 507 `STORAGE_BUCKET_FULL` with no `trashUrl`. Match by `name` too (the existing `is()` pattern).

Integration `tests/integration/storage-quota.test.ts` (local Supabase, `SupabaseStorageUsageStore(adminClient())`, `WORKSPACE_STORAGE_QUOTA_BYTES` set small in the test):
- Two Workspaces. Fill A to the quota through the guarded Memory storage. A's next upload gets 507 from `toHttpError`; B's upload succeeds.
- `ingestManualProduct` for full A throws **and** no new `source_products` row exists.
- `generateScenesForProduct` for full A throws before any `credit_reservations` row is created.

## Acceptance Criteria
- Every upload route (`products/upload`, `products/[id]/images`, `scenes/batch-upload`, `scenes`, `shop-profiles/[id]/slot-template`) returns 507 `STORAGE_FULL` for a Workspace at its quota, while another Workspace can still upload.
- No upload lists the bucket.
- A full Workspace never gets an empty product from Harvest, and is never charged credits for a cloud scene that can't be saved.
- `corepack pnpm check` and the new integration test pass.
- **Deploy:** ship together with 05 and run the reconcile once right after (spec, deploy order). Until then every counter is 0.

## Comments
