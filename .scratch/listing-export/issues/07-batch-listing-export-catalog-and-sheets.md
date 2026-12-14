# 07: Batch Listing Export from Catalog selection and the Sheets page

**Parent Spec:** [Listing Export](../spec.md) (decisions A2, A3, A9)
**Blocked by:** 04 (builder and data route); also after 06 (`catalog-client.tsx`) and 05 (`sheets-client.tsx`), which 04 already implies
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `export`, `catalog`, `sheets`
**Estimated Effort:** Medium (2 h)

## Problem
Batch export exists only on the Sheets page (`src/app/(app)/sheets/sheets-client.tsx:238-283`). It calls the server route `export/batch-pack`, which zips the whole shop in one function response (`src/app/api/workspaces/[workspaceId]/export/batch-pack/route.ts:37-39`, `:70`), the P19 failure. The Sheets page's per-row pack (`:226-235`) also still uses the server route. Catalog has no export action for selected rows. The owner wants single-product and batch export from the Catalog selection, both built in the browser.

## What to do
1. **Builder, batch mode** (`src/lib/export/listing-export.ts` from 04):
   - One `listing.xlsx` with one row per product, in item-number order.
   - Images in `images/<NNN>-<slug>/01-main.jpg`, …. Photo links and each row's "Photos folder" link point inside that folder.
   - ZIP name `listings-<shop-slug>-<YYYY-MM-DD>.zip`.
   - The builder rejects more than 50 rows (the data route already does).
2. **Catalog** (`src/app/(app)/catalog/catalog-client.tsx`):
   - New batch-bar button "Export listings (.zip)" next to `Upload Scenes` (`:1898-1906`).
   - Enabled for 1–50 selected rows. Above 50 it is disabled with the title "Select up to 50 listings per export".
   - Flow: call `export/listing-data`, then `buildListingExportZip(…, { mode: "batch" })`, then download.
   - Show progress ("Adding photo 12 of 40") and a summary toast with existing tones: ok, or info "Exported 8 listings · 2 photos missing".
   - The selection stays after the export.
3. **Sheets page** (`sheets-client.tsx`):
   - The per-row pack (`:226-235`) uses single mode.
   - The batch button (`:238-283`) exports the active shop's **approved** listings (`sheetEligible` from 05), up to 50. If there are more, export the first 50 by item number and tell the Operator to use the Catalog selection for the rest.
   - Update the card copy at `:469` to describe the new contents (`listing.xlsx` + `images/`).
4. After this ticket, nothing in the UI calls `/export/pack` or `/export/batch-pack`. Check with a grep and record the result in `## Comments`, for ticket 08.

## Files
- `src/lib/export/listing-export.ts`
- `src/app/(app)/catalog/catalog-client.tsx`
- `src/app/(app)/sheets/sheets-client.tsx`
- verify journey `studio-approve-export.{md,mjs}`

Sequential: ticket 10 edits `sheets-client.tsx` after this one.

## Tests (write first)
- **Unit** `tests/unit/listing-export.test.ts`, red first:
  - Batch of 2 products with 2 photos each → `images/001-a/01-main.jpg`, `images/002-b/01-main.jpg`, no name collisions.
  - The sheet has 2 data rows, and each folder link points to its own folder.
  - The Photo columns are sized to the product with the most photos.
  - 51 rows → throws.
- **Verify journey:**
  - After the Studio steps, open `/catalog`, tick the journey's product, and click "Export listings (.zip)".
  - Assert the batch layout (`listing.xlsx` + `images/<NNN>-<slug>/01-main.jpg`) and that row 2 of the sheet matches the Studio export.
  - Add the new sub-feature `catalog-batch-export` to the feature doc.

## Acceptance criteria
- Selecting 3 products in Catalog and exporting produces one ZIP whose `listing.xlsx` has 3 rows with working relative photo and folder links after unzipping (manual Excel or LibreOffice check, noted in `## Comments`).
- With 51 selected, the button is disabled and says why.
- The Sheets page's batch and per-row downloads no longer hit `/export/batch-pack` or `/export/pack` (network panel).

## Verification
Local Supabase only. Never use `.env.local`. Run `corepack pnpm check` and `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-export`.

## Comments

- **2026-12-14, old route callers (for ticket 08).** `grep -rn "export/pack\|batch-pack" src --include=*.ts --include=*.tsx`, excluding `src/app/api`: no matches. Nothing in the UI calls `/export/pack` or `/export/batch-pack`. The routes themselves, `createListingPackZip`, `createBatchListingPacksZip` and their tests are still there for ticket 08 to remove.
- **Sheets batch** exports the active shop's approved listings (`sheetEligible`), first 50 by item number; when there are more, the toast tells the Operator to select the rest in Catalog.
- **Manual 3-product Excel/LibreOffice check: not done yet.**
