# 08: Retire the server listing-pack routes

**Parent Spec:** [Listing Export](../spec.md) (decision A10)
**Blocked by:** 07, plus a human gate: the owner has done one real export on production with the browser builder
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `export`, `cleanup`
**Estimated Effort:** Low (1 h)

## Problem
After 07, the old server export is dead code that still carries the P19 risk:
- `products/[productId]/export/pack` and `export/batch-pack` build the whole ZIP in memory and return it in one function response.
- `batch-pack` with no ids zips every product in the workspace.

They also produce a different layout (`listing.txt`, `listing.json`, `scene-NN-…`), so any old link would hand the Operator a stale format. The owner left the decision to remove them to this ticket.

## Decision
**Remove them.** A repo grep (at `0dd53be`) finds no reader of `listing.txt` or `listing.json` outside the old routes, the old tests and the verify journey. That journey is rewritten in 04. The extension and the planned Etsy Helper feed (`.scratch/etsy-listing-helper/`) do not use the pack. If the grep in step 1 finds a new caller, stop, keep the routes, and note why in `## Comments`.

## What to do
1. Grep `src/`, `extension/`, `.claude/skills/` and `tests/` for `export/pack`, `export/batch-pack`, `createListingPackZip`, `createBatchListingPacksZip`, `formatListingText`, `formatListingJson`, `listing.json` and `listing.txt`.
2. Delete:
   - `src/app/api/workspaces/[workspaceId]/products/[productId]/export/pack/route.ts`
   - `src/app/api/workspaces/[workspaceId]/export/batch-pack/route.ts`
3. In `src/services/listing-pack-export-service.ts`:
   - Remove `createListingPackZip` (`:210-288`), `createBatchListingPacksZip` (`:290-383`), `formatListingText` and `formatListingJson` (`:123-208`).
   - Remove the now-unused `JSZip`, `sanitizeImageBuffer` and `fetchImageBuffer` imports.
   - Keep `fetchBatchProductExportBundles`, `fetchProductExportBundle` and `buildListingExportData`.
4. Tests:
   - Remove the old ZIP cases in `tests/unit/listing-pack-export-service.test.ts` (`:50`, `:65`, `:80`, `:147`). Keep `:200`.
   - Remove `tests/integration/export-api-routes.test.ts:201` and `:236`.
   - Move the tenant-isolation case (`:266`) to cover `export/listing-data` instead, so isolation coverage is not lost.
5. Update `MEMORY.md` "Implemented MVP Features" / export wording if it names the listing-pack ZIP.

## Files
- the two route files (deleted)
- `src/services/listing-pack-export-service.ts`
- `tests/unit/listing-pack-export-service.test.ts`
- `tests/integration/export-api-routes.test.ts`
- `MEMORY.md` (wording only)

## Tests
- Red first: change the isolation test to target `listing-data` with a foreign product id, and see it fail if the route leaks. It should already pass from 04, which confirms the coverage moved.
- `corepack pnpm check` and the integration suite pass. `next build` has no route for `/export/pack` or `/export/batch-pack`.

## Acceptance criteria
- `GET /api/workspaces/<ws>/products/<id>/export/pack` returns 404.
- Studio, Catalog and Sheets exports still work (the `studio-approve-export` journey passes).
- A grep for the removed function names returns nothing outside `.scratch/`.

## Verification
Local Supabase only. Never use `.env.local`. Run `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-export` and the integration file.
