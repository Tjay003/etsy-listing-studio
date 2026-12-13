# 04: "Storage full" message with a Go to Trash button in every upload flow

**Parent Spec:** [Storage Quota](../spec.md) (P22; decision 6, user story 3)
**Blocked by:** 03
**Status:** `ready-for-agent`
**Labels:** `ui`, `storage`
**Estimated Effort:** Medium (2–3 h)

## Problem
After 03, a full Workspace gets a 507 `{ error, code: "STORAGE_FULL", trashUrl }`. The upload UIs don't know that code:
- They show `error` as plain text, mixed into per-file failure lists (`harvest-client.tsx:225-232`, `scene-studio-pane.tsx:604-608`).
- They show no way to free space.
- The Catalog batch scene modal reads only `errJson.error` (`batch-scene-upload-modal.tsx:143-146`).

## What to do
1. `src/lib/single-file-upload.ts`:
   - Add a client error class `StorageFullError extends Error` (`name = "StorageFullError"`, `trashUrl: string | null`).
   - In `readJsonOrThrow` (`:70-88`) and `errorMessageOf` (`:91-98`), parse `code`. For `STORAGE_FULL`, `readJsonOrThrow` throws `StorageFullError(error, trashUrl)`. `STORAGE_BUCKET_FULL` throws a plain `Error(error)`.
   - Keep the 413 → "over 4 MB" mapping unchanged.
   - Export `isStorageFullError(err)`, which checks `instanceof` or `name`.
2. New `src/components/storage-full-notice.tsx`:
   - An inline alert (`role="alert"`) with the server's message and a **Go to Trash** link (`next/link` to `trashUrl`, default `/catalog?status=trashed`).
   - Uses only existing status tokens (`bg-danger-bg text-danger-fg` or `bg-warn-bg text-warn-fg`, CODING_STANDARDS §2) and `focus-ring`.
3. Use it in each flow. When any file in a batch fails with `StorageFullError`:
   - Stop sending the rest. Add an abort flag checked in the `send` callback; files not yet sent are reported as "not uploaded".
   - Show the notice **once**, above the per-file error list. Don't repeat the message for every file.

   | Flow | File | Where |
   | --- | --- | --- |
   | Harvest photo drop | `src/app/(app)/harvest/harvest-client.tsx` | first-photo catch `:248-252`, extra photos `:225-232` |
   | Studio drop-back | `src/components/studio/scene-studio-pane.tsx` | `:589-627` |
   | Studio cloud scene generation | `scene-studio-pane.tsx` | `:501-507`: today it calls `errorMessageOf` on non-ok. Check `res.status === 507` and read the JSON code first |
   | Catalog batch scene modal | `src/components/studio/batch-scene-upload-modal.tsx` | `:143-146`: use `readJsonOrThrow` (one file per request is already how the Studio flow works) or parse `code` directly. The row shows the notice |
   | Shop Profile slot template | `src/app/(app)/shop-profiles/shop-profile-form.tsx` | `:164-167` |
4. Copy stays exactly the server's: `Storage full: 2.0 of 2 GB used. Empty Trash or delete old products`. Button label: `Go to Trash`.

## Files
- `src/lib/single-file-upload.ts`
- new `src/components/storage-full-notice.tsx`
- `src/app/(app)/harvest/harvest-client.tsx`
- `src/components/studio/scene-studio-pane.tsx`
- `src/components/studio/batch-scene-upload-modal.tsx`
- `src/app/(app)/shop-profiles/shop-profile-form.tsx`
- `tests/unit/single-file-upload.test.ts`; new `tests/unit/storage-full-notice.test.ts`
- new `.claude/skills/verify-etsy-studio/scripts/journeys/storage-full.mjs` + `features/storage-full.md`, plus a row in the SKILL.md journey table

## Test first (red first)
- `tests/unit/single-file-upload.test.ts`:
  - A 507 response with `code: "STORAGE_FULL"` → `readJsonOrThrow` rejects with a `StorageFullError` carrying the message and `trashUrl`.
  - `STORAGE_BUCKET_FULL` → a plain `Error`.
  - 413 still gives `OVERSIZE_UPLOAD_MESSAGE`.
- `uploadFilesOneByOne` with an abort flag: after the first `StorageFullError`, no further `send` calls happen.
- `tests/unit/storage-full-notice.test.ts`: render to static HTML (same approach as `tests/unit/confirm-dialog.test.ts`). It contains the message, `role="alert"`, and a link `href="/catalog?status=trashed"` named `Go to Trash`.
- `tests/unit/ui-color-guard.test.ts` and `tests/unit/tailwind-classes.test.ts` still pass.

## Acceptance Criteria
- In each of the five flows, a full Workspace sees `Storage full: X.X of 2 GB used. Empty Trash or delete old products` once, and a `Go to Trash` button that opens Catalog on the Trash tab.
- A batch stops sending files after the first storage-full response.
- Harvest creates no product when the Workspace is full (03's pre-check). The notice appears and there is no "Product created" success message.

## Verify (UI journey `storage-full`)
- Setup with the `admin` client: get the verify Operator's Workspace id (`workspaceIdFor` in `scripts/lib.mjs`). Upsert `workspace_storage_usage` to `bytes_used = 2 * 1024 ** 3`, remembering the old row.
- `/harvest`: drop one `photo()` and submit. Expect a `role="alert"` with text `/^Storage full: 2\.0 of 2 GB used/`, and a link `Go to Trash`. `fact("no product created", …)`: no new `source_products` row since the start.
- Click `Go to Trash`. The URL ends with `/catalog?status=trashed`, and the `Trash (N)` filter is active.
- Teardown (in `finally`): restore the original `workspace_storage_usage` row.
- `shot()` the alert.

## Comments
