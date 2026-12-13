# 06: Sheets: re-sync an approved row on re-approve and price change

**Parent Spec:** [Listing Export](../spec.md) (decisions D4–D5)
**Blocked by:** 05 (same service file and eligibility rule)
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `sheets`, `studio`, `catalog`
**Estimated Effort:** Medium (2 h)

## Problem
Once a row is in the Operator's sheet, later changes never reach it unless they click `Sync` again. Two cases matter:
- **The price changes.** Studio `saveProductFields` (`src/components/studio/copywriter-pane.tsx:536-546`) and Catalog `handleSavePrice` (`src/app/(app)/catalog/catalog-client.tsx:669-717`) both PATCH the product, and nothing re-syncs.
- **The draft is edited and re-approved.** An edit forces re-approval (`drafts/[draftId]/route.ts:52-64`). The next approve (`src/services/copywriting-service.ts:1340-1379`) does not re-sync.

The owner decided the row must update when an approved listing changes. This needs no schema change.

## What to do
1. **Pure decision** in `google-sheets-sync-service.ts`: `shouldResyncSheetRow({ wasSynced, hasApprovedDraft, change: "reapproved" | "price" })`. It is true only when `wasSynced` and `hasApprovedDraft`. For `price`, the caller passes it only when the value actually changed (normalize `""` to `null` before comparing).
2. **Server helper** `markSheetRowStale(db, workspaceId, productId)`. It sets `last_synced_at = null`, so the row shows as pending if the background sync fails. It returns nothing.
3. **Approve route** (`.../drafts/[draftId]/approve/route.ts`):
   - Read the product's `last_synced_at` before calling `approveDraft`.
   - After approving, if `shouldResyncSheetRow` says so, call `markSheetRowStale` and respond `{ ok, draft, sheetResync: true }`. Otherwise respond with `sheetResync: false`.
4. **Product PATCH** (`src/app/api/workspaces/[workspaceId]/products/[productId]/route.ts:28-66`):
   - When `body.quotation_price !== undefined`, read the current price and `last_synced_at` first.
   - After `updateProduct` (`src/services/ingest-service.ts:859-897`), check for an approved draft. If the price changed and a re-sync is due, mark the row stale and add `sheetResync: true` to the response.
   - Keep `updateProduct` itself generic.
5. **Client helper** (new) `src/lib/sheets-resync-client.ts`: `resyncSheetRow(workspaceId, productId)` POSTs `/export/sheets { productId }` and returns `{ ok, message }`. Handle non-JSON error bodies with an `res.ok` check and a `res.text()` fallback.
6. **Studio** (`copywriter-pane.tsx`):
   - In `handleApproveDraft` (`:549-601`), collect `sheetResync` from both the approve response and the price PATCH, and call `resyncSheetRow` **once** if either is true.
   - When `saveProductFields` is used on its own for a price change and the response says `sheetResync`, call it too.
   - Toasts: "Sheet row updated" (ok), or "Sheet row not updated: <reason>. It is pending on the Sheets page." (error).
   - Disable `Sync to Sheet` (`:1513-1519`) unless the current draft is approved, with the title "Approve this version first".
7. **Catalog** (`catalog-client.tsx` `handleSavePrice`): when the PATCH response says `sheetResync`, call `resyncSheetRow` without blocking the UI and toast the result.
8. Draft edits never sync by themselves: unreviewed text must not reach the sheet. Add a code comment at the approve route explaining this.

## Files
- `src/services/google-sheets-sync-service.ts`
- `src/app/api/workspaces/[workspaceId]/products/[productId]/drafts/[draftId]/approve/route.ts`
- `src/app/api/workspaces/[workspaceId]/products/[productId]/route.ts`
- new `src/lib/sheets-resync-client.ts`
- `src/components/studio/copywriter-pane.tsx`
- `src/app/(app)/catalog/catalog-client.tsx`

Sequential: ticket 04 edits `copywriter-pane.tsx` after this one, and ticket 07 edits `catalog-client.tsx`.

## Tests (write first)
- **Unit** `tests/unit/google-sheets-sync-service.test.ts`, red first. `shouldResyncSheetRow` table:
  - Never synced → false.
  - Synced and approved, re-approved → true.
  - Synced and approved, price changed → true.
  - Synced but no approved draft → false.
- **Integration** `tests/integration/export-api-routes.test.ts` (or a new `sheets-resync.test.ts`), with a mocked webhook `fetch`:
  - A synced product with an approved draft: PATCH a new price → `sheetResync: true` and `last_synced_at` is null.
  - PATCH the same price again → `sheetResync: false`.
  - A never-synced product → `sheetResync: false`.
  - Edit an approved draft → `needs_review`, and `last_synced_at` is unchanged. Re-approve → `sheetResync: true`.
- **Unit** for `resyncSheetRow` with a stubbed `fetch`: an ok response, a JSON error, and a non-JSON 502.

## Acceptance criteria
- For a listing already in the sheet: changing its price in Catalog or Studio updates the row within one request, with no extra click, and a toast confirms it.
- Editing the title shows "Edited — approve again" and the sheet is unchanged. Re-approving updates the row.
- If the webhook fails, the product shows as pending on the Sheets page.

## Verification
Local Supabase only. Never use `.env.local`. Mock the webhook in tests; the verify shop has no Apps Script URL, so the journey does not cover the webhook call. Run `corepack pnpm check` and the integration files.
