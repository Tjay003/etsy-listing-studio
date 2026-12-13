# 11: Sheets: alt texts as the new last column

**Parent Spec:** [Listing Export](../spec.md) (decision F5)
**Blocked by:** 03 (alt text data + `resolveAltText`), 10 (same template and service files; column 14 must exist so alt text lands last)
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `sheets`, `apps-script`
**Estimated Effort:** Low (1–1.5 h)

## Problem
Alt text (ticket 03) reaches the export `.xlsx` (ticket 04) but not the Operator's Google Sheet. The owner decided it goes in as a **new last column**, so no existing column shifts. After ticket 10 the layout is 13 v3 columns plus `Photos (Drive)` in column 14. Alt texts become column 15.

## What to do
1. **Pure formatter** in `src/services/google-sheets-sync-service.ts`: `formatAltTextCell(photos)` returns one line per photo in Gallery Order, `"01: <alt text>"`, using `resolveAltText`. A blank alt text (`""`) is written as `"01: "`, so line numbers still match the photo files. No photos → `""`.
2. **Payload:** each row gets `alt_texts: string`, and each `photos[]` entry gets `alt_text`. `alt_texts` is sent even when signing is off, because alt text needs no Drive.
3. **Template** (`src/lib/export/google-apps-script-template.ts`, still v4, before any Operator is told to update):
   - Add column 15 to both `SCHEMA_COLUMNS` lists: `{ key: "alt_texts", header: "Alt Texts" }`.
   - `formatItemRow` returns 15 values. Column 15 = `item.alt_texts || ""`.
   - The header upgrade from 10 adds "Alt Texts" after "Photos (Drive)".
   - Set the column width (about 320) and wrap for column 15 in `ensureHeaderRow` / `applyColumnFormatting`.
   - Update the header comment's column list.
4. Update the TS `SCHEMA_COLUMNS` test, which today expects exactly 13 (`tests/unit/google-apps-script-template.test.ts:9-26`), to expect 15 in this order.

## Files
- `src/services/google-sheets-sync-service.ts`
- `src/lib/export/google-apps-script-template.ts`
- `tests/unit/google-apps-script-template.test.ts`
- `tests/unit/google-sheets-sync-service.test.ts`

## Tests (write first)
- **Unit**, red first:
  - `formatAltTextCell` covers a stored text, the template default (`null`), blank (`""`) and the ordering.
  - The payload has `alt_texts` with signing on and with signing off.
- **Sandbox** (from 10):
  - v4 on a fresh sheet has 15 headers ending in "Alt Texts".
  - On a v3 sheet (13 columns) the upgrade adds columns 14 and 15 and leaves columns 1–13 untouched.
  - On a sheet already upgraded by v4 (14 columns), only column 15 is added.
  - The frozen v3 fixture still writes 13 cells and ignores `alt_texts`.

## Acceptance criteria
- After an Operator updates to v4 and syncs, the sheet shows "Alt Texts" as the last column with `01: …` lines that match the Drive file names. No existing column moved.
- A v3 script keeps writing 13 columns with no error.
- Alt-text defaults add no AI call (no `/jobs` request during sync).

## Verification
Local only: unit tests and the vm sandbox. Never use `.env.local`. The live sheet check is part of the owner's manual production check in ticket 10, done once for both tickets.
