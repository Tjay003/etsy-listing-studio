# 04: Browser-built Listing Export for one product (`listing.xlsx` + ordered images)

**Parent Spec:** [Listing Export](../spec.md) (decisions A1–A9)
**Blocked by:** 03 (alt text + Gallery Order helpers, same journey), 06 (both edit `copywriter-pane.tsx`)
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `export`, `studio`, `dependency`
**Estimated Effort:** High (3 h)

## Problem
The export ZIP is built on the server and returned in one function response (`src/app/api/workspaces/[workspaceId]/products/[productId]/export/pack/route.ts:55`). Vercel caps responses at 4.5 MB, so a few real photos break it (P19). A photo that fails to fetch is dropped silently (`src/services/listing-pack-export-service.ts:267`). The pack holds `listing.txt` and `listing.json`, not something the Operator can work from. The owner decided:
- The browser builds a ZIP with `listing.xlsx` and `images/01-main.jpg`, `02-….jpg`… in Gallery Order.
- Photo cells are relative hyperlinks, plus an "open folder" link.

## What to do
1. **Dependency.**
   - Before adding anything, run `next build` and note the First Load JS of `/studio/[productId]`.
   - `corepack pnpm add write-excel-file`, then build again and record the gzipped difference in this ticket's `## Comments`.
   - Fallback (spec A5): if it adds more than about 50 KB gzipped, or the `HYPERLINK` formula fails the manual check below, remove it and write a minimal SpreadsheetML writer on the existing `jszip` instead (one sheet, inline strings, formula cells).
   - No other new dependency. `jszip` is already in `package.json`.
2. **Data route.** New `POST /api/workspaces/[workspaceId]/export/listing-data`, body `{ productIds: string[] }`, 1–50 ids (zod; 400 otherwise). It returns JSON only:
   `{ rows: ListingExportRow[] }` where each row is `{ productId, itemNumber, folderName: "<NNN>-<slug>", title, description, tags: string[], price, category, copyApproved, photos: [{ variantId, position, fileName, storagePath: "/api/storage/<r2_key>", altText }] }`.
   - Build it in a new `buildListingExportData(db, workspaceId, productIds)` in `listing-pack-export-service.ts`. Reuse `fetchBatchProductExportBundles` (`:85-121`, copy rule "approved, else latest"; see spec open question 2).
   - Use the product query from the old routes (`trashed_at is null`).
   - Photos come from `orderGalleryPhotos`, `galleryFileName` and `resolveAltText`.
   - The item number and slug use the existing format (`:272-275`).
   - Tenant isolation: products and scenes are filtered by `workspace_id`, and unknown ids are left out.
3. **Metadata scan.** Move `JpegSegment` and `parseJpegSegments` (`src/services/image-metadata-scrubber.ts:405-453`) into new `src/lib/jpeg-metadata.ts`, with no `sharp` import, and import them back in the scrubber. Add `findJpegMetadataSegments(bytes: Uint8Array)`. It reports APP1 Exif/XMP, APP11 JUMBF/C2PA and APP13 IPTC. First check what `sanitizeImageBuffer` emits (for example ICC in APP2) and allow exactly that.
4. **Client builder.** New `src/lib/export/listing-export.ts`. It must not import `sharp`, `server-only` or `node:*`.
   - `buildListingSheet(rows, mode: "single" | "batch")` returns a cell matrix:
     - Header: `Item`, `Etsy Title`, `Description`, `Tags`, `Price`, `Category`, `Photos folder`, then `Photo 1 (main)`, `Alt text 1`, `Photo 2`, `Alt text 2`, … up to the largest photo count.
     - Photo cells are formula cells `=HYPERLINK("images/01-main.jpg","01-main.jpg")`. Batch mode uses `images/<folderName>/…`.
     - The folder cell is `=HYPERLINK("images/","Open images folder")` (batch: the product's folder).
     - Tags are joined with `, `. Price is the stored text, or empty.
     - Escape `"` inside formulas by doubling it.
   - `buildListingExportZip(rows, { mode, fetchBytes, writeXlsx, onProgress })` returns `{ bytes, fileName, notes }`:
     - Images are fetched with `runPool(…, 3, …)` (`src/lib/run-pool.ts`). `fetchBytes` is injected; the browser passes `(path) => fetch(path, { credentials: "same-origin" })`. Always use `storagePath`, never `public_url`.
     - Each JPEG is checked with `findJpegMetadataSegments`. A failed fetch or a photo with metadata is left out and listed in `notes`.
     - `notes` also lists more than 20 photos, copy that is not approved, and products with no photos.
     - `export-notes.txt` is written only when `notes` is not empty.
     - Single-mode name: `listing-<NNN>-<slug>.zip`.
5. **Studio.** `copywriter-pane.tsx` `handleDownloadPack` (`:660-669`):
   - Call the data route, then `buildListingExportZip(..., { mode: "single" })`, then download the Blob with an object URL and revoke it afterwards.
   - The `Pack (.zip)` button (`:1524-1529`) shows progress ("Adding photo 2 of 5") and is disabled while running.
   - Toast: ok when there are no notes; info "Exported with 1 photo missing" when photos were left out.
   - The Sheets page buttons stay on the old server routes until ticket 07.
6. Add **Listing Export** to `GLOSSARY.md`: "The browser-built ZIP of `listing.xlsx` plus Sanitized Asset photos in Gallery Order; replaces the server listing pack."

## Files
- `package.json`, `pnpm-lock.yaml`
- new `src/app/api/workspaces/[workspaceId]/export/listing-data/route.ts`
- `src/services/listing-pack-export-service.ts`
- new `src/lib/jpeg-metadata.ts`
- `src/services/image-metadata-scrubber.ts`
- new `src/lib/export/listing-export.ts`
- `src/components/studio/copywriter-pane.tsx`
- `GLOSSARY.md`
- verify journey `studio-approve-export.{md,mjs}`

## Tests (write first)
- **Unit** `tests/unit/listing-export.test.ts`, red first. Use a fake `fetchBytes` and the real writer:
  - Unzip the result with JSZip. The file list is exactly `listing.xlsx` plus `images/01-main.jpg`, `images/02-…jpg` in Gallery Order.
  - The sheet XML holds `HYPERLINK("images/01-main.jpg"`.
  - Alt text cells: a stored value, the default (stored `null`), and blank (stored `""`).
  - A title containing `"` is escaped.
  - A fetch that fails produces `export-notes.txt` naming the file; it is not dropped silently.
  - A JPEG carrying Exif is left out and noted.
  - 21 photos: all exported, plus a note.
- **Unit** `tests/unit/jpeg-metadata.test.ts`:
  - Exif, XMP, IPTC and JUMBF fixtures are detected.
  - Output of `sanitizeImageBuffer` (run in the Node test) passes.
  - The scrubber's existing tests still pass after the move.
- **Integration** `tests/integration/export-api-routes.test.ts`:
  - `listing-data` returns ordered photos, `storagePath`, resolved alt text and `fileName`.
  - 0 ids or 51 ids → 400.
  - Another workspace's id is left out.
  - No session → 401.
- **Verify journey** `studio-approve-export`. Rewrite the "Pack" step:
  - The ZIP holds exactly `listing.xlsx`, `images/01-main.jpg` and `images/02-photo.jpg`.
  - Read `xl/worksheets/sheet1.xml` (and shared strings, if the writer uses them) with JSZip: row 2 has the draft title, price `18.50` and `HYPERLINK("images/01-main.jpg"`.
  - Both images decode as JPEG with no EXIF (`sharp`, in the journey script).
  - `01-main.jpg` is the photo moved first in ticket 02's step. Alt text 1 is `Brass lamp on oak desk`.
  - Update the feature doc's file list and Gotchas. Keep the note that local dev does not show the Vercel limit, and add that the pack is now built in the browser.

## Acceptance criteria
- In Studio, `Pack (.zip)` downloads `listing-<NNN>-<slug>.zip`. The network panel shows one JSON request plus one `/api/storage/…` request per photo, and no `/export/pack` request.
- After unzipping on Windows, opening `listing.xlsx` in Excel or LibreOffice and clicking the Photo 1 link opens `images/01-main.jpg`. The folder link opens the `images` folder. This is a manual check; record the result in `## Comments`.
- A missing photo shows up in the toast and in `export-notes.txt`.
- The gzipped size added by the dependency is recorded.

## Verification
Local Supabase only (the verify app on `127.0.0.1:3099` uses local disk storage). Never use `.env.local`. Run `corepack pnpm check`, the integration file, and `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-export`. Production needs ticket 01 pushed before this merges.

## Comments

- **2026-12-14, bundle size (`write-excel-file` 4.1.13).** One `next build` was run, after the change (RAM is tight, so there is no separate "before" build). The writer is imported as `write-excel-file/universal-single-thread` (no Web Worker) and loaded with `import()` only when an export starts, so it is not part of First Load JS. Its async chunk is 71.4 KB raw / **19.6 KB gzipped**. The static code added to Studio/Catalog/Sheets (`listing-export.ts` + `jpeg-metadata.ts` + helpers) is about 2.4 KB gzipped. JSZip (27.8 KB gzipped) was already a dependency and is now also loaded on demand. After the build: `/studio/[productId]` First Load JS 175 kB, `/catalog` 162 kB, `/sheets` 108 kB. Below the ~50 KB threshold, so the SpreadsheetML fallback was not needed.
- **Formula cells.** `write-excel-file` writes `<f>` as given, so the adapter strips the leading `=` (SpreadsheetML stores formulas without it). The sheet XML holds `<f>HYPERLINK("images/01-main.jpg","01-main.jpg")</f>`.
- **Manual Excel/LibreOffice link check: not done yet.** Needs a person to unzip a real export and click Photo 1 and the folder link.
