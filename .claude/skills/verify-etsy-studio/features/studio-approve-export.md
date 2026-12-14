# Studio approve and export

A seller creates a product from a supplier photo, drops generated scenes into Studio, puts them in Gallery Order (Main Photo first), edits one photo's alt text, types a price, approves the draft and downloads the Listing Export, then exports the same listing again from a Catalog selection. The browser builds the ZIP: `listing.xlsx` plus `images/01-main.jpg`, `images/02-photo.jpg` in Gallery Order (batch: `images/<NNN>-<slug>/…`). The photos carry no EXIF, and the sheet row holds the approved draft's title, description, tags, category, the typed price, a relative `HYPERLINK` per photo, an "Open images folder" link and each photo's alt text.

## Sub-features

- `scene-batch-drop` saves dropped images as scrubbed, approved scene variants with a `Scrubbed & saved N clean scenes` message. They join the end of the Gallery Order (`position` 1, 2).
- `gallery-order` shows a `Gallery order` strip of approved photos. #1 carries a `Main photo` badge. `Move photo N earlier` / `Move photo N later` (and drag on the thumbnail) save `position` through `PUT …/scenes/order`. The order survives a reload.
- `alt-text` gives each strip photo an `Alt text` box (label `Alt text for photo N`), prefilled with the template default `<listing title> – <scene label>` and marked `default`. It saves on blur through `PATCH …/scenes/<id>` `{ alt_text }`. No AI request.
- `approve-with-price` marks the draft and the product `approved` and saves the typed `quotation_price`, with a `Version vN approved!` toast.
- `pack-export` downloads `listing-<NNN>-<slug>.zip` from the `Pack (.zip)` button. The browser builds it: one `POST …/export/listing-data` (JSON) plus one `GET /api/storage/<key>` per photo, no `/export/pack`. The button shows `Adding photo N of M` while it runs.
- `pack-contents` holds exactly `listing.xlsx`, `images/01-main.jpg`, `images/02-photo.jpg`. The photos are the stored Sanitized Assets byte for byte (no EXIF). `listing.xlsx` row 2 carries the draft copy, price `18.50`, `=HYPERLINK("images/01-main.jpg",…)` and the alt text.
- `catalog-batch-export` ticks the product in `/catalog` and clicks `Export listings (.zip)` in the batch bar. It downloads `listings-<shop-slug>-<YYYY-MM-DD>.zip` with `images/<NNN>-<slug>/01-main.jpg`, `…/02-photo.jpg` and `listing.xlsx`, whose row 2 matches the Studio export and links inside the product's folder. The toast says `Exported 1 listing` and the selection stays.

## How to get to it (user POV)

- Sidebar `Harvest` → drop a photo in the dropzone, type a title, `Create product` → `Open in Studio →`.
- In `/studio/<productId>`, the `Batch Drop Generated Scenes` card is shown when cloud scene generation is off (always under the harness).
- The `Gallery order` strip sits at the top of the `Scene variants` card once at least one scene is approved.
- The bottom bar of the `Vision copywriter` pane holds the `Price # Studio approve and export

A seller creates a product from a supplier photo, drops generated scenes into Studio, puts them in Gallery Order (Main Photo first), edits one photo's alt text, types a price, approves the draft and downloads the Listing Export, then exports the same listing again from a Catalog selection. The browser builds the ZIP: `listing.xlsx` plus `images/01-main.jpg`, `images/02-photo.jpg` in Gallery Order (batch: `images/<NNN>-<slug>/…`). The photos carry no EXIF, and the sheet row holds the approved draft's title, description, tags, category, the typed price, a relative `HYPERLINK` per photo, an "Open images folder" link and each photo's alt text.

## Sub-features

- `scene-batch-drop` saves dropped images as scrubbed, approved scene variants with a `Scrubbed & saved N clean scenes` message. They join the end of the Gallery Order (`position` 1, 2).
- `gallery-order` shows a `Gallery order` strip of approved photos. #1 carries a `Main photo` badge. `Move photo N earlier` / `Move photo N later` (and drag on the thumbnail) save `position` through `PUT …/scenes/order`. The order survives a reload.
- `alt-text` gives each strip photo an `Alt text` box (label `Alt text for photo N`), prefilled with the template default `<listing title> – <scene label>` and marked `default`. It saves on blur through `PATCH …/scenes/<id>` `{ alt_text }`. No AI request.
- `approve-with-price` marks the draft and the product `approved` and saves the typed `quotation_price`, with a `Version vN approved!` toast.
- `pack-export` downloads `listing-<NNN>-<slug>.zip` from the `Pack (.zip)` button. The browser builds it: one `POST …/export/listing-data` (JSON) plus one `GET /api/storage/<key>` per photo, no `/export/pack`. The button shows `Adding photo N of M` while it runs.
- `pack-contents` holds exactly `listing.xlsx`, `images/01-main.jpg`, `images/02-photo.jpg`. The photos are the stored Sanitized Assets byte for byte (no EXIF). `listing.xlsx` row 2 carries the draft copy, price `18.50`, `=HYPERLINK("images/01-main.jpg",…)` and the alt text.
- `catalog-batch-export` ticks the product in `/catalog` and clicks `Export listings (.zip)` in the batch bar. It downloads `listings-<shop-slug>-<YYYY-MM-DD>.zip` with `images/<NNN>-<slug>/01-main.jpg`, `…/02-photo.jpg` and `listing.xlsx`, whose row 2 matches the Studio export and links inside the product's folder. The toast says `Exported 1 listing` and the selection stays.

## How to get to it (user POV)

- Sidebar `Harvest` → drop a photo in the dropzone, type a title, `Create product` → `Open in Studio →`.
- In `/studio/<productId>`, the `Batch Drop Generated Scenes` card is shown when cloud scene generation is off (always under the harness).
- The `Gallery order` strip sits at the top of the `Scene variants` card once at least one scene is approved.
 field, `Approve vN` and `Pack (.zip)`.
- Sidebar `Catalog` → tick a row's `Select #NNN` box → `Export listings (.zip)` in the dark batch bar (enabled for 1–50 selected rows; above 50 it is disabled with the title `Select up to 50 listings per export`).

## Driving it with drive.mjs

Preconditions:

- None. The journey creates its own product, so it never touches products other journeys use.
- It inserts one listing draft (v1) through the service role, because a draft only comes from the copy worker or a paid API.

- **Seed.** `/harvest`: set the dropzone file input, fill the title, click `Create product`, read the product id from `Open in Studio →`.
- **Scenes.** `/studio/<id>`: set the Batch Drop card's file input with two EXIF-carrying JPEGs. Wait for `Scrubbed & saved 2 clean scenes`. Two `scene_variants` rows exist, both `approved`.
- **Gallery order.** Positions are `{1, 2}`. The journey reads both stored scenes through `/api/storage/<r2_key>` and records their mean colour (the two inputs are blue and red). Photo #1 shows `Main photo`, #2 does not. Click `Move photo 2 earlier`. In the DB the moved row now has `position` 1 and the other 2. After `page.reload()`, strip item #1's `<img src>` is the moved row's `r2_key` and it shows `Main photo`.
- **Alt text.** Photo 2's box holds `<draft title> – photo 2` and is marked `default`. Fill photo 1's box with `Brass lamp on oak desk` and press Tab. In the DB the moved row's `alt_text` is that text; the other row's `alt_text` stays `null`. No non-GET request to `/jobs`, `scene-prompts`, copywriting, `…/scenes` generation or a provider host fires during the edit.
- **Approve.** Fill `Add price` with `18.50`, click `Approve v1`, wait for `Version v1 approved!`. The product row has `status` `approved` and `quotation_price` `18.50`; the draft has `review_status` `approved`.
- **Export.** Record requests, click `Pack (.zip)`, save the download under `downloads/`. The only `/export/` request is `POST …/export/listing-data`; the `fetch` requests to `/api/storage/` are exactly the two scene keys (the gallery's `<img>` reads are ignored).
- **Pack.** The name matches `listing-<NNN>-<slug>.zip`. The ZIP holds exactly `images/01-main.jpg`, `images/02-photo.jpg`, `listing.xlsx`. Both photos decode as JPEG with no EXIF (`sharp`). `01-main.jpg` equals the moved photo's stored bytes (read back through `/api/storage/<r2_key>`) and its mean colour matches the moved photo, not the former #1. The journey reads `xl/worksheets/sheet1.xml` and `xl/sharedStrings.xml` with JSZip: row 1 is the header (`Item` … `Alt text 2`); row 2 has the item number, the draft title, description, tags (`, `-joined), price `18.50`, category, `=HYPERLINK("images/","Open images folder")`, `=HYPERLINK("images/01-main.jpg",…)`, alt text `Brass lamp on oak desk`, `=HYPERLINK("images/02-photo.jpg",…)` and the template default `<draft title> – photo 2`.
- **Catalog batch.** `/catalog` → the product's row → `Select #NNN` → the batch bar shows `1 selected` and `Export listings (.zip)` is enabled. Click it and save the download. The only `/export/` request is `POST …/export/listing-data`. The name matches `listings-<shop-slug>-<YYYY-MM-DD>.zip`; the ZIP holds exactly `images/<NNN>-<slug>/01-main.jpg`, `images/<NNN>-<slug>/02-photo.jpg`, `listing.xlsx` (folder = the single ZIP's `<NNN>-<slug>`). The sheet has 2 rows; row 2's copy, price and alt text equal the Studio export's row 2, and the folder and photo links point inside `images/<NNN>-<slug>/`. `Exported 1 listing` shows and `1 selected` is still visible.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-export`.

## Gotchas

- The listing draft is inserted directly in the DB. Copy comes from the CLI worker (`cli_queue` mode) or a paid API, and the harness runs neither. Scenes do go through the real UI (Batch Drop), so their scrubbing is the app's own.
- Reordering is driven with the `Move photo 2 earlier` button, not native drag-and-drop (Playwright's HTML5 drag is unreliable). Both paths call the same `PUT …/scenes/order`.
- The more-than-20-photos warning is not driven here (it would need 21 drops). It only shows a message and never blocks.
- The journey never clicks `Sync to Sheet`. The Sheets webhook needs a real https Apps Script URL, and the verify shop has none.
- It does not cover the Vercel 4.5 MB function response limit (proposal P19). Local `next dev` streams any size, and the journey's scenes are a few KB each. The Listing Export is now built in the browser, so the export itself no longer sends a ZIP through a function; only single photos go through `/api/storage`.
- The Studio request check counts only `fetch`-type `/api/storage` requests. If Chromium served a photo from its HTTP cache without a network event, that count would drop below 2; the stored-bytes comparison still proves the photo is right.
- The ZIP is built by `src/lib/export/listing-export.ts` in the page, so it holds the stored bytes as they are. The metadata check there is a JPEG segment scan (`src/lib/jpeg-metadata.ts`), not `sharp`; a photo that fails it, or a download that fails, is left out and listed in `export-notes.txt`. The journey's clean run writes no `export-notes.txt`.
- The relative links are only checked as formula text. Clicking them in Excel or LibreOffice after unzipping is a manual check.
- The Sheets page buttons (per-row `ZIP`, `Export N approved listings`) use the same browser builder; this journey does not drive them.
- The Studio page may log `404` console errors for raw photos of older verify products. Those products were created from another checkout, whose `.scratch/local-storage/` holds their bytes. They are recorded in `problems` and do not fail the drive.
- Each run adds one product (`Verify export lamp <time>`) to the verify workspace. It becomes the newest product, which `studio-approve-price` and `catalog-details-and-trash` then act on.
