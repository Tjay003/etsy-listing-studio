# 05: Load all drafts and scenes in one query each for batch Sheets sync

**Parent Spec:** [Improvement Proposals](../proposals.md) (P20)
**Blocked by:** none
**Status:** `resolved`
**Estimated Effort:** Low

## Problem
`syncBatchToGoogleSheets` (`src/services/google-sheets-sync-service.ts:392`) runs one `listing_drafts` query and one `scene_variants` query per product, one after another, inside the loop at `:448-462`. "Sync all" on 200 products makes 400 round trips, which risks the 300 s route limit.

## What to do
1. Before the loop, load the drafts and the scenes for all product ids in one query each (`.in("product_id", ids)`), scoped to the workspace. Group them in a `Map` by product id.
2. Keep the selection rules exactly as they are today: approved draft, else the latest draft; the same scene filter and order.
3. Watch the 1,000-row cap (`supabase/config.toml` `max_rows = 1000`). Many drafts per product can push one flat query past it. Either:
   - reuse the per-product embedded-resource pattern from `src/services/product-status-service.ts` (`loadSheetsProducts`, added for P18), or
   - page the queries with `.range()`.
   Pick one and say which in Comments.
4. Do not change the webhook calls or the row format.

## Files
- `src/services/google-sheets-sync-service.ts`
- maybe `src/services/product-status-service.ts` (reuse)

## Test first
- Unit (mock client): a batch of 3 products makes 2 data queries, not 6, and builds the same rows as before.
- Integration (local Supabase): 2 products, one with an approved draft and a newer unapproved draft. The row uses the approved one.

## Acceptance Criteria
- Batch sync makes a constant number of DB queries, whatever the product count.
- Rows sent to the webhook are byte-for-byte the same as before for the same data.

## Comments
- Picked the embedded-resource pattern (not `.range()` paging). `syncBatchToGoogleSheets` now calls `loadSheetsProducts` from `src/services/product-status-service.ts`, which gained an optional `{ shopProfileId, productIds }` filter. One `source_products` query brings each product's shop profile, its approved draft (latest approved by version), its latest draft and its scenes, so a batch is 1 read whatever the product count (down from 1 + 2 per product). The 1,000-row cap then applies only to the product list, like the Sheets page, and each embed is limited per product.
- Selection rules are the same: approved draft if any, else the highest version; scenes are all of the product's `scene_variants` with no filter or order, as before. The webhook calls, payload shape and `last_synced_at` update did not change.
- Behavior change: a failed products query now throws (the route returns 500) instead of quietly answering "success, 0 synced". Drafts and scenes are scoped through the workspace-filtered product, not a separate `workspace_id` filter. `syncBatchToGoogleSheets` now takes the typed `Db` client. Its only caller already passes one.
- Files: `src/services/google-sheets-sync-service.ts`, `src/services/product-status-service.ts`, `tests/unit/google-sheets-sync-service.test.ts`, new `tests/integration/sheets-batch-sync.test.ts`.
- Verified: the new unit test (fake PostgREST client, 3 products) fails on the old code (7 reads: `listing_drafts`/`scene_variants` per product) and passes now (1 read), and the webhook rows equal `build13ColumnPayload` output for the same draft/scene choice. Typecheck and eslint are clean. The integration test (approved v1 + newer unapproved v2 → row uses v1) is written but **not run**: the local Supabase stack was not running in this lane.
