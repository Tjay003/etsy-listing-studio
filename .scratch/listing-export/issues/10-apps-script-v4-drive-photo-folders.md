# 10: Apps Script v4: Drive photo folders + Drive link column

**Parent Spec:** [Listing Export](../spec.md) (decisions C1–C7)
**Blocked by:** 02 (Gallery Order + file names), 09 (signed links), 07 (both edit `sheets-client.tsx`); after 05/06 (same sync service file)
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `sheets`, `apps-script`, `drive`
**Estimated Effort:** High (3 h; the last acceptance step needs the owner's Google account)

## Problem
The Operator's photos live only in the app or in a downloaded ZIP, not next to their Google Sheet. The owner decided:
- **No** Google sign-in or OAuth in the app.
- Instead, extend the webhook template the app already gives Operators (`src/lib/export/google-apps-script-template.ts`). The script saves each product's photos into a Drive folder per product, fetching the signed links the app sends (ticket 09), and writes the Drive link into the sheet.
- Old v3 scripts must keep working.

## What to do
### App side (`src/services/google-sheets-sync-service.ts`, sheets route)
1. Add to each row in the payload (`build13ColumnPayload`, `:111-201`, or a wrapper):
   - `payload_version: 4`
   - `photo_folder: "<NNN>-<slug>"`
   - `photos: [{ position, file_name, variant_id, url }]`, in `orderGalleryPhotos` order with `galleryFileName` names, the same as the ZIP. `url` comes from `buildSignedStorageUrl(origin, r2_key)`.
   - If signing is off (`null`), **leave `photos` out**, so the script will not touch Drive.
   - `origin` comes from `new URL(request.url).origin` in `src/app/api/workspaces/[workspaceId]/export/sheets/route.ts`, passed down. Never from client input.
2. When `photos` are present:
   - Batch sync POSTs at most 5 items per request (loop over chunks; one failed chunk stops the batch and reports which products were sent).
   - The webhook timeout rises from 20 s/30 s (`:343`, `:451`) to 120 s.
   - Add `export const maxDuration = 300; export const runtime = "nodejs";` to the sheets route.
3. `testWebhookConnection` (`:210-266`): also read a numeric `version` from the `doGet` JSON (integer 1–99, else ignore) and return `scriptVersion`. Keep the "never echo the body" rule (`:238-239`).

### Script side (template v4)
4. In the template string:
   - Bump the header comment to v4 (`:35-68`) and add column 14 to both `SCHEMA_COLUMNS` (TS `:6-20` and script `:125-139`): `{ key: "drive_folder", header: "Photos (Drive)" }`.
   - **Header upgrade:** `ensureHeaderRow` (`:218-246`) today writes headers only on an empty sheet. Add: if row 1 has fewer headers than `SCHEMA_COLUMNS`, write only the missing headers to the right. Never move or overwrite an existing column.
   - `formatItemRow` (`:274-304`) returns 14 values. Column 14 keeps the cell's current value when the item has no `photos`, so a sync without signing does not wipe an existing link.
   - **New `syncPhotosToDrive(item, shopName)`.** Call it in `processListingSync` (`:185-216`) **after** the row is written, wrapped in try/catch so a Drive error never loses the row.
     - Folders: root `Etsy Listing Studio Photos` (id cached in `PropertiesService.getScriptProperties()`; recreate if trashed) → shop folder → `photo_folder`.
     - Index the existing files by description (= `variant_id`). Rename a moved file to its new `file_name`. Fetch missing ones in one `UrlFetchApp.fetchAll` with `muteHttpExceptions`, and `createFile(blob.setName(file_name))` with `setDescription(variant_id)`.
     - `setTrashed(true)` files whose description is not in the payload.
     - Return the folder URL. Write it to column 14 as `=HYPERLINK("<url>","Open photos")`.
     - Report per-item `drive: { saved, renamed, trashed, failed }` in the response `details`.
   - `doGet` (`:116-123`) returns `{ status: "online", version: 4, … }`.
   - New top-level `function authorizeDrive() { DriveApp.getRootFolder(); UrlFetchApp.getRequest("https://www.google.com"); }`, with a comment telling the Operator to run it once.
   - Column formatting (`:368-389`) and sorting (`:391-398`) work with 14 columns. Sorting already uses `getLastColumn()`.
5. **Freeze the old script.** Before editing, save today's template text as `tests/fixtures/apps-script-v3.gs.txt`.

### Operator update steps (shown in the app)
6. The new script text appears where Operators already get it: **Sheets & Export page (`/sheets`) → Apps Script card → `View Apps Script`** (`src/app/(app)/sheets/sheets-client.tsx:348`). That opens the template modal (`:914-963`). Add an "Updating from v3" block to the modal's instructions (`:946-955`) with exactly these steps:
   1. Click **Copy Code** in this window.
   2. Open your Google Sheet → **Extensions › Apps Script**.
   3. Select everything in `Code.gs`, paste, and click **Save**.
   4. In the function list at the top, pick **`authorizeDrive`** and click **Run**. Allow access to Google Drive when Google asks. This happens once.
   5. Click **Deploy › Manage deployments**, then the pencil icon on your web app. Under **Version**, choose **New version**, then click **Deploy**. Your Web App URL stays the same, so nothing changes in this app.
   6. If you chose **New deployment** instead, copy the new Web App URL and paste it into the Web App URL box on this page.
   7. Click **Test connection**. It should say "Script v4".
7. **Sheets page:** after a connection test, show "Script v4" or "Script v3 – update to save photos to Google Drive" (link opens the modal). Use existing tokens only.

## Files
- `src/services/google-sheets-sync-service.ts`
- `src/app/api/workspaces/[workspaceId]/export/sheets/route.ts`
- `src/app/api/workspaces/[workspaceId]/export/sheets/test/route.ts` (pass `scriptVersion`)
- `src/lib/export/google-apps-script-template.ts`
- `src/app/(app)/sheets/sheets-client.tsx`
- new `tests/helpers/apps-script-sandbox.ts`
- new `tests/fixtures/apps-script-v3.gs.txt`
- `tests/unit/google-apps-script-template.test.ts`
- `tests/unit/google-sheets-sync-service.test.ts`

Sequential: ticket 11 edits the template and the sync service right after this one. **Ship 10 and 11 in the same release**, and announce the script update only after both are live.

## Tests (write first)
- **Sandbox** `tests/helpers/apps-script-sandbox.ts`: run a template string in `node:vm` with in-memory fakes for `SpreadsheetApp` (sheets, ranges, `setValues`, `getValues`, `insertRowBefore`, `sort`, `insertCheckboxes`, data validation), `DriveApp` (folders, files, descriptions, trash), `UrlFetchApp.fetchAll`, `ContentService`, `LockService` and `PropertiesService`. Call `doPost({ postData: { contents } })` and `doGet()`.
- **Unit** `tests/unit/google-apps-script-template.test.ts`, red first:
  - v4 on an empty sheet writes 14 headers, and an item with 2 photos creates `01-main.jpg` and `02-…jpg` in `Etsy Listing Studio Photos/<shop>/<folder>` and writes the link in column 14.
  - Re-sync after a reorder renames files without fetching. A removed photo is trashed. A new one is fetched.
  - A failed photo fetch still writes the row and reports `failed: 1`.
  - v4 on an existing 13-column v3 sheet adds the header "Photos (Drive)" in column 14 and changes no other header or cell.
  - An item without `photos` makes no `DriveApp` or `UrlFetchApp` call and keeps column 14's old value.
  - `doGet` reports version 4.
  - **Backward compatibility:** the frozen **v3** fixture given a v4 payload writes exactly the same 13 cells as with a v3 payload, with no error.
- **Unit** `tests/unit/google-sheets-sync-service.test.ts`:
  - With signing on (test secret), the payload has ordered `photos` with signed URLs on the request origin and `galleryFileName` names.
  - With signing off, there is no `photos` key.
  - A 12-product batch posts 3 requests (5 + 5 + 2).
  - `testWebhookConnection` returns `scriptVersion: 4` from `{"status":"online","version":4}` and ignores `"version":"x"`.

## Acceptance criteria
- Unit and sandbox tests pass. `corepack pnpm check` passes.
- The `View Apps Script` modal shows the v4 script and the update steps above.
- **Human check (owner, production, real Google account),** recorded in `## Comments`:
  1. Update a test sheet's script with the steps above.
  2. Sync one approved listing with 3 photos.
  3. Its Drive folder holds `01-main.jpg`… in Gallery Order, and column 14 links to it.
  4. Reorder the photos, sync again, and check that the files were renamed.

  This also answers spec open question 1 (can Google reach production `/api/storage`?).
- An Operator still on v3 who syncs after deploy sees their 13 columns unchanged.

## Verification
Local only for code: unit tests and the vm sandbox. Never use `.env.local`. Local `next dev` cannot be reached by Google, so the live Drive check is the owner's manual step on production, after `STORAGE_LINK_SECRET` is set in Vercel (ticket 09).
