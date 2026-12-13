# 05: Sheets: send only approved listings, never empty rows

**Parent Spec:** [Listing Export](../spec.md) (decisions D1–D3)
**Blocked by:** none (no schema change; can run in parallel with 01 and 09)
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `sheets`, `bug`
**Estimated Effort:** Medium (2 h)

## Problem
The Operator's Google Sheet is their publishing to-do list, but today it gets unapproved and empty rows. The sources:
- `src/services/product-status-service.ts:180`: `loadSheetsProducts` sets `draft: approved ?? latest`, so a product with only an unapproved Listing Draft sends that draft.
- `product-status-service.ts:148-171`: no filter for products without any draft. `build13ColumnPayload` (`src/services/google-sheets-sync-service.ts:142-147`) then falls back to the supplier title and supplier description, with empty category and tags, and labels the row `Draft` (`:122-136`).
- `google-sheets-sync-service.ts:310-318`: single sync also uses "approved, else latest", with no eligibility check. Studio `Sync to Sheet` (`src/components/studio/copywriter-pane.tsx:628-657`) can send unapproved copy.
- `src/app/(app)/sheets/sheets-client.tsx:105-108`: "pending" means "never synced", whatever the status. `:201-203` sends **every** product of the shop when nothing is pending. Observed in P11: "Sync 5 pending rows" next to "0 approved listings".

## What to do
1. **Pure rule** in `google-sheets-sync-service.ts`: `isSheetEligible({ approvedDraft })` is true only when an approved draft exists and its `title.trim()` is not empty. Product `status` alone never qualifies: it stays `approved` after a draft is edited back to `needs_review` (`drafts/[draftId]/route.ts:52-64`).
2. **`loadSheetsProducts`** (`product-status-service.ts:148-185`): return both `approvedDraft` (the latest approved version) and `latestDraft` instead of the merged `draft`. Keep the single query and the per-product embed limits (the 1,000-row-cap fix must stay). Add `sheetEligible: boolean`.
3. **Batch sync** (`syncBatchToGoogleSheets`, `:393-497`):
   - Build rows from `approvedDraft` only, and skip ineligible products.
   - Return `{ success, count, syncedIds, skipped: [{ id, reason: "not_approved" }] }`.
   - When a shop has nothing eligible, do **not** POST to its webhook.
   - Update `last_synced_at` only for products actually sent.
4. **Single sync** (`syncProductToGoogleSheets`, `:276-391`):
   - Pick the latest approved draft only.
   - If ineligible, throw `ValidationError("Approve this listing in Studio before sending it to Google Sheets.")` before any webhook call.
5. **Route** `src/app/api/workspaces/[workspaceId]/export/sheets/route.ts`: pass `skipped` through in the batch response.
6. **Sheets page** (`sheets-client.tsx`):
   - `approvedProducts` = `sheetEligible`.
   - `pendingRows` = eligible and `!last_synced_at`.
   - The batch button sends pending ids. When none are pending it sends all **eligible** ids, never every product. Labels: "Sync N approved rows" or "Re-sync all N approved rows", disabled at 0.
   - The table uses `approvedDraft ?? latestDraft` for display only.
   - Each row shows "Needs approval" with its `Sync` button disabled when the product is not eligible.
   - The toast reports skipped counts: "Synced 4 · 2 not approved".
   - Update the row type (`:25-56`).

## Files
- `src/services/google-sheets-sync-service.ts`
- `src/services/product-status-service.ts`
- `src/app/api/workspaces/[workspaceId]/export/sheets/route.ts`
- `src/app/(app)/sheets/sheets-client.tsx`
- `src/app/(app)/sheets/page.tsx` (type cast only, if needed)

Sequential: 06, 10 and 11 edit `google-sheets-sync-service.ts` after this ticket. 07 and 10 edit `sheets-client.tsx`.

## Tests (write first)
- **Unit** `tests/unit/google-sheets-sync-service.test.ts`, red first:
  - `isSheetEligible`: approved with a title → true; approved with a blank title → false; only `needs_review` → false; no draft → false.
  - Batch with mixed products: the webhook body holds only the approved ones, and `skipped` lists the others.
  - All ineligible: `fetch` is never called and `count` is 0.
  - Single sync of an unapproved product throws `ValidationError` and never calls `fetch`.
  - Keep the `:281` "constant number of queries" test green.
- **Integration** `tests/integration/sheets-batch-sync.test.ts`:
  - Keep `:10` ("sends the approved draft even when a newer unapproved draft exists").
  - Add "skips products with no approved draft and does not set their last_synced_at".
  - Add "posts nothing when no product is approved".
- **Integration** `tests/integration/export-api-routes.test.ts:113`: approve the seeded draft first, and add a case where single sync of an unapproved product returns 400.

## Acceptance criteria
- With 5 products and 0 approved, the Sheets page shows "0 approved listings", the sync button is disabled, and no webhook call happens.
- After approving 2 of them, the button reads "Sync 2 approved rows" and the webhook receives exactly 2 items, each with a non-empty Etsy title.
- Studio `Sync to Sheet` on an unapproved draft shows the "Approve this listing…" error.

## Verification
Local Supabase only. Never use `.env.local`. Point the webhook at a mocked `fetch` in tests. The verify shop has no real Apps Script URL, so the journey does not click Sync. Run `corepack pnpm check` and both integration files.
