# 06: Empty Trash automatically after 30 days

**Parent Spec:** [Storage Quota](../spec.md) (P22; decisions 8, 10, 11, 13)
**Blocked by:** 02, 05
**Status:** `ready-for-agent`
**Labels:** `storage`, `cron`, `irreversible-delete`
**Estimated Effort:** Medium (2–3 h)

## Problem
Moving a product to Trash only sets `source_products.trashed_at` (`src/services/ingest-service.ts:820-838`). Its raw photos and Scene Variants stay in R2 forever, and there is no permanent delete. The Catalog also promises "You can restore it anytime from the Trash tab" (`src/app/(app)/catalog/catalog-client.tsx:614`, `:2582`). After this ticket that promise is no longer true.

## What to do
1. New `src/lib/trash-retention.ts`: `export const TRASH_RETENTION_DAYS = 30;` and `trashCutoff(now = new Date()): string`, which returns the ISO time `now - 30 days`.
2. New `src/services/trash-purge-service.ts`:
   - `purgeProductForever(serviceDb, storage, { workspaceId, productId, cutoffIso | null, reason, dryRun })`:
     1. `deleteProductObjects(storage, { workspaceId, productId, reason, dryRun })` in **prefix-listing mode** (from 05). This deletes every object under `workspaces/<ws>/products/<pid>/`, orphans included.
     2. Unless dry run, delete the row:
        ```ts
        serviceDb.from("source_products").delete()
          .eq("id", productId).eq("workspace_id", workspaceId)
          .not("trashed_at", "is", null)
          // when cutoffIso is set, also:
          .lt("trashed_at", cutoffIso)
        ```
        Use `{ count: "exact" }`. `count === 0` means the product was restored mid-run. Log it as `restored-during-purge` and don't treat it as an error.
     3. Cascades remove `product_images`, `scene_variants`, `jobs`, `listing_drafts` and `scene_prompt_packs`. `credit_ledger.product_id` becomes null, so ledger history is kept.
     4. Return `{ objectsDeleted, bytesDeleted, rowDeleted }`.
   - `purgeExpiredTrash(serviceDb, storage, { now, limit = 100, dryRun })`:
     - Select `id, workspace_id, trashed_at` where `trashed_at < trashCutoff(now)`, ordered by `trashed_at` ascending, `limit`.
     - Purge each one in turn. One failure is logged and the loop continues.
     - Log a summary line `[trash-purge] candidates=<n> purged=<n> failed=<n> restored=<n> bytes=<b> dryRun=<bool>`.
3. Cron route (`src/app/api/cron/storage-maintenance/route.ts` from 05): run `purgeExpiredTrash` **before** the reconcile, so the counters reflect the purge. Add `trashPurge` to the JSON body. `?dryRun=1` covers both steps.
4. Copy in `catalog-client.tsx`:
   - Toast detail `:614` → `You can restore it from the Trash tab for 30 days.`
   - Dialog `:2582` → `Move "<title>" to Trash? You can restore it for 30 days. After that it is deleted for good, with its photos.`
   - Build both from `TRASH_RETENTION_DAYS`; don't hard-code 30.
   - Also update the Trash empty or filter hint, if one exists, the same way.
5. Update `.claude/skills/verify-etsy-studio/features/catalog-details-and-trash.md` (step text for the dialog copy). The journey selects by dialog name `Move listing to Trash?`, which doesn't change.

## Files
- new `src/lib/trash-retention.ts`
- new `src/services/trash-purge-service.ts`
- `src/app/api/cron/storage-maintenance/route.ts`
- `src/app/(app)/catalog/catalog-client.tsx` (copy)
- new `tests/unit/trash-purge.test.ts`, new `tests/integration/trash-purge.test.ts`, `tests/unit/cron-route.test.ts`
- `.claude/skills/verify-etsy-studio/features/catalog-details-and-trash.md`

## Test first (red first)
Unit `tests/unit/trash-purge.test.ts` (Memory storage, mocked or recorded Db):
- `trashCutoff(new Date("2026-12-31T03:00:00Z"))` → `2026-12-01T03:00:00.000Z`.
- Purging Workspace A / product P1 deletes only keys under `workspaces/A/products/P1/`. Objects of A/P10 (look-alike), A/P2, B/P1-same-uuid-different-ws, and `workspaces/A/shop-profiles/…` all survive.
- Dry run: no `storage.delete`, no `.delete()` on `source_products`, and the `[storage-delete] … dryRun=true` and `[trash-purge] … dryRun=true` lines are logged.
- A row delete with `count: 0` → reported as `restored`, not `failed`.
- One product's storage error doesn't stop the next product.

Integration `tests/integration/trash-purge.test.ts` (**local Supabase only**, `adminClient()`, injected `MemoryStorageService`):
- Operator A has products P-old (`trashed_at = now - 31d`), P-young (`now - 29d`) and P-live (not trashed), each with 2 objects and a `scene_variants` row. Operator B has P-old-B (`now - 40d`).
- `purgeExpiredTrash` → P-old and P-old-B rows are gone, along with their `product_images`/`scene_variants` (cascade) and objects. P-young and P-live are untouched, rows and objects.
- Set P-old's `trashed_at = null` between candidate select and delete (inject via a hook, or call `purgeProductForever` with a cutoff after restoring) → the row survives (`restored`).
- Cron route test: purge runs before reconcile. Assert the order with spies.

## Acceptance Criteria
- After one cron run, a product in Trash for 31 days is gone (row and every object under its prefix). A product in Trash for 29 days, and every live product, are untouched.
- Each purged product logs one `[storage-delete] … reason=trash-purge` line, and each run logs one `[trash-purge]` summary.
- `?dryRun=1` lists what would be purged and changes nothing.
- The Catalog Trash toast and dialog say "30 days".
- `corepack pnpm check` and the new integration test pass.

## Verify (UI)
Run `catalog-details-and-trash`. It still passes, and `shot()` shows the new dialog copy. The purge itself has no UI. To check it locally:
- With the `admin` client, set a throwaway product's `trashed_at` to 31 days ago.
- Call `GET http://localhost:3099/api/cron/storage-maintenance` with the verify instance's `CRON_SECRET`. Add `CRON_SECRET` to `serverEnv` for this, or call `purgeExpiredTrash` directly from a script.
- Confirm the product's folder under `.scratch/local-storage/workspaces/<ws>/products/<pid>/` is gone.

## Comments

**2026-12-14, builder (branch `feat/sq06-08-trash-purge`).** Built as written, plus:

- The product is checked again right before its objects are deleted, because a run can reach it minutes after picking it. A product restored before then keeps its photos as well as its row.
- If any object fails to delete, the row stays and the next run retries.
- `STORAGE_DELETE_DRY_RUN=true` also keeps the row, not only the objects.
- A run starts no new product after 200 s, so the reconcile still fits in the 300 s limit. The rest go next day.
- Before the first live run, call `/api/cron/storage-maintenance?dryRun=1` and read `trashPurge.products`: products already in Trash for more than 30 days are purged on the first run.
