# Spec: Listing Export (photo order, alt text, browser ZIP, Sheets and Drive)

**Slug:** `listing-export`
**Status:** ready-for-agent (spec and tickets written 2026-12-14; build not started)
**Source:** proposals P03, P06, P11 and P19 in [`../improvement-proposals/proposals.md`](../improvement-proposals/proposals.md), plus the owner's decisions A to F (2026-12-14). Those decisions are final. Do not reopen them.
**Builders read:** `AGENTS.md`, this spec, [`context-map.md`](./context-map.md) and their own ticket. Line numbers are at commit `0dd53be` (branch `docs/specs-export-storage`).
**Related ADRs:** [0001 Supabase + R2](../../docs/adr/0001-supabase-for-multi-tenant-auth-db-storage.md) (storage and the `/api/storage` gate), [0003 dual-mode copywriting](../../docs/adr/0003-dual-mode-copywriting-adapter-cli-and-api.md), [0004 credit wallet](../../docs/adr/0004-usage-based-credit-wallet-and-admin-grants.md) (alt text must not add AI cost).

---

## Problem

The last pipeline step, from "copy and photos are ready" to "listing is live on Etsy", is unreliable in four ways:

1. **Photo order is random (P03).** `scene_variants` has no position column (`supabase/migrations/20261110000001_core_schema.sql:113-131`). The export query has no `order` (`src/services/listing-pack-export-service.ts:100-104`). So `scene-01`, `scene-02` follow whatever order Postgres returns (`:261-263`, `:355-357`). Etsy uses photo 1 as the search thumbnail, and the Operator has no way to choose it. Studio's "In gallery · #n" pill uses the index in the whole grid, not a gallery position (`src/components/studio/scene-studio-pane.tsx:1732`).
2. **Export ZIPs will break on Vercel (P19).** `products/[productId]/export/pack` and `export/batch-pack` build the ZIP in memory and return it in one function response (`route.ts:55`, `route.ts:70`). Vercel caps function responses at 4.5 MB. A few real 1–3 MB Scene Variants are enough to break it. A failed photo is also dropped without telling anyone (`listing-pack-export-service.ts:267`, `:362`). The pack is `listing.txt` + `listing.json`, which the Operator must still retype into Etsy by hand.
3. **The Google Sheet gets wrong rows (P11).** Unapproved and empty rows come from these places today:
   - `src/services/product-status-service.ts:180`: `loadSheetsProducts` gives each product `draft: approved ?? latest`, so a product with only an unapproved Listing Draft sends that draft.
   - `product-status-service.ts:148-171`: `loadSheetsProducts` does not filter out products with no draft. `build13ColumnPayload` (`src/services/google-sheets-sync-service.ts:142-144`) then falls back to the supplier title and supplier description, with an empty category and empty tags. That is an "empty" row labeled `Draft` (`:122-136`).
   - `google-sheets-sync-service.ts:317-318`: single-product sync also uses "approved, else latest", with no eligibility check. Studio's `Sync to Sheet` (`src/components/studio/copywriter-pane.tsx:628-657`) sends unapproved copy.
   - `src/app/(app)/sheets/sheets-client.tsx:105-108`: "pending" means "never synced", whatever the status. `:201-203` sends every product in the shop when nothing is pending.
   - Edits are missed. Changing the price or re-approving after an edit never updates the row. Only a manual `Sync` does.
4. **No alt text and no Drive copy (P06, owner).** Etsy asks for alt text on each photo. The app has no field for it (`listing_drafts` and `scene_variants` have none). The Operator's photos exist only inside the app or a downloaded ZIP, not next to their Google Sheet.

## Solution

- **Gallery order (B).** One additive migration adds `position` and `alt_text` to `scene_variants`. In Studio the Operator drags approved Scene Variants into order. The first one is the **Main Photo** (the Etsy thumbnail). Studio warns, but does not block, when a listing has more than 20 photos.
- **Alt text (F).** Each approved photo in Studio gets one editable alt-text box, max 250 characters. The default comes from a template (listing title + the photo's scene name), not from AI. The text is stored per Scene Variant.
- **Browser-built export (A).** The browser builds a ZIP that holds `listing.xlsx` (one row per product: title, description, tags, price, category, alt texts, photo links) and `images/01-main.jpg`, `02-….jpg`… in gallery order. Photo cells are hyperlinks with relative paths, so they work after unzipping, and there is an "open folder" link. This covers one product (Studio) and a batch (Catalog selection and the Sheets page). The server only sends small JSON and single images, so the 4.5 MB response limit no longer applies to the whole pack.
- **Sheets: approved only (D).** Only products with an approved Listing Draft are sent. Rows are never empty. When an already-synced approved listing is re-approved or its price changes, the row is updated again.
- **Drive via the Operator's own Apps Script (C).** The webhook template gets a v4. It saves each product's photos into a Drive folder per product and writes the Drive link into the sheet. Photos come from short-lived signed links the app sends. Old v3 scripts ignore the new fields and keep working. Alt texts go into a new last column.

## User Stories

1. As an Operator, I drag my approved photos into the order I want, and the first one is marked as the main photo.
2. As an Operator, I see a warning when a listing has more than 20 approved photos, but I can still save and export.
3. As an Operator, each approved photo has an alt-text box that is already filled with a sensible default. I can edit it (max 250 characters) or clear it so Etsy writes its own.
4. As an Operator, I click `Pack (.zip)` in Studio and get a ZIP with `listing.xlsx` and my photos named `01-main.jpg`, `02-….jpg` in my order. The photo links in the spreadsheet open the photos after I unzip.
5. As an Operator, I select several listings in Catalog and export them as one ZIP with one spreadsheet row per product.
6. As an Operator, an export with large photos works in production, and if a photo cannot be added, the export says which one.
7. As an Operator, my Google Sheet only gets approved listings, never half-empty rows.
8. As an Operator, when I change the price of an approved listing that is already in my sheet, or re-approve it after an edit, its row updates without another click.
9. As an Operator, after updating my Apps Script once, each synced product has a Drive folder with its photos in order, and the sheet links to it.
10. As an Operator who has not updated my script, sync keeps working exactly as before.
11. As an Operator, my sheet gets an "Alt Texts" column at the end, and none of my existing columns move.

## Implementation Decisions

Owner decisions are marked **(owner)**. Decisions made in this spec from reading the code are marked **(spec)**.

### A. Export ZIP built in the browser

1. **(owner)** The browser builds the ZIP, not the server. The server returns only JSON (`POST /api/workspaces/[workspaceId]/export/listing-data`, at most 50 product ids) and single images. This removes the P19 risk for the pack.
2. **(owner)** The ZIP contents:
   - Single product: `listing.xlsx`, `images/01-main.jpg`, `images/02-<scene>.jpg`, …
   - Batch **(spec)**: one `listing.xlsx` with one row per product. Images go in per-product folders, `images/<NNN>-<slug>/01-main.jpg`, so file names never collide.
   - Images are in gallery order. `export-notes.txt` is added only when something needs reporting: missing photos, more than 20 photos, a photo refused by the metadata check, or copy that is not approved.
3. **(owner)** The file is `.xlsx`, not `.csv`. Photo cells are hyperlinks with relative paths. **(spec)** They are written as `=HYPERLINK("images/01-main.jpg","01-main.jpg")`. Each row also gets an "open folder" link to `images/` (batch: `images/<NNN>-<slug>/`). Relative links work in Excel, LibreOffice and Numbers after unzipping. They do not work after uploading the file to Google Sheets. The Drive flow (C) covers that case.
4. **(spec) Sheet columns:** `Item`, `Etsy Title`, `Description`, `Tags` (comma-joined), `Price` (as stored, empty when none; never invented, see P09), `Category`, `Photos folder`, then pairs `Photo 1 (main)`, `Alt text 1`, `Photo 2`, `Alt text 2`, … up to the largest photo count in the export.
5. **(spec) Libraries:**
   - ZIP: **`jszip`**, already a dependency (`package.json`) and already used in the browser by the Cleaner (`src/app/(app)/scrubber/page.tsx`). No new zip library.
   - XLSX: **`write-excel-file`**, using its browser entry and `toArrayBuffer()`, with the result placed into the JSZip. It is small, maintained, and supports `Formula` cells, which the `HYPERLINK` cells use.
   - Rejected: `exceljs` (about 1 MB minified, heavy for a client bundle) and SheetJS `xlsx` (the npm package is stuck at 0.18.5 with open advisories; newer builds come only from SheetJS's own CDN).
   - Ticket 04 must measure the added gzipped client size in the `next build` output and record it.
   - Fallback: if the package adds more than about 50 KB gzipped, or the `HYPERLINK` formula does not open the photo in Excel or LibreOffice, write a minimal in-repo SpreadsheetML writer on JSZip instead (one sheet, inline strings, formula cells). No other dependency.
6. **(owner)** Images are fetched from storage. **(spec) Finding:** there are no signed storage URLs in this codebase today. `public_url` is `/api/storage/<key>`, a session-gated, workspace-checked route (`src/services/storage-service.ts:285-292`, `src/app/api/storage/[...key]/route.ts:31-68`). `.env.example:19-21` says `R2_PUBLIC_BASE_URL` must stay unset in production. So the browser fetches `/api/storage/${r2_key}` on the same origin with the session cookie, which is the same way Studio already shows these images. It never uses a bucket domain. Fetches run 3 at a time with the existing `runPool` (`src/lib/run-pool.ts`).
7. **(spec) The Sanitized Asset guarantee holds without `sharp` in the browser.** Every write path to `scene_variants` scrubs before upload: generation (`src/services/scene-generation-service.ts:341-344`) and drop-back (`src/services/scene-prompt-service.ts:452-455`). The browser re-checks each JPEG with a small pure segment scan (APP1 Exif/XMP, APP11 JUMBF/C2PA, APP13 IPTC). This scan is extracted from the scrubber's `parseJpegSegments` (`src/services/image-metadata-scrubber.ts:411`) into a module that does not import `sharp`. A photo that fails is left out and listed in `export-notes.txt`. This should never happen.
8. **(spec) Copy rule for export stays as today:** the approved Listing Draft, else the latest. The Sheets rule (D) is stricter on purpose, because the sheet is the publishing list. The export marks unapproved copy in `export-notes.txt`. See open question 2.
9. **(spec) Limits:**
   - At most 50 products per export.
   - Catalog disables the button above 50 and says why.
   - The Sheets page exports the active shop's approved listings, up to 50.
   - A single image is still one function response. A Scene Variant over 4.5 MB fails alone and is reported, not dropped silently (see Risks).
10. **(owner)** The current server export keeps working until the new one ships everywhere. **(spec)** Ticket 08 then removes `export/pack`, `export/batch-pack`, `createListingPackZip` and `createBatchListingPacksZip`. Nothing else reads `listing.txt` or `listing.json` (grep: only the verify journey and the old tests). Removing them also removes the 4.5 MB risk on those routes. The other two in-memory ZIP routes named in P19 (`scenes/download`, `scene-prompts/batch-download`) are out of scope.

### B. Gallery order and Main Photo

1. **(owner)** One additive migration adds `scene_variants.position integer null` (and `alt_text`, see F). Existing approved rows are backfilled by created order (1..n per product). Unapproved rows stay `null`.
2. **(spec) Ordering rule:** the Gallery Order is the product's **approved** Scene Variants sorted by `position` ascending (nulls last), then `created_at`, then `id`. The pure helper `orderGalleryPhotos` in `src/lib/domain/photo-order.ts` implements it, and Studio, export, Drive and Sheets all use it. Index 1 is the Main Photo.
3. **(spec) Writes:**
   - Approving a Scene Variant appends it (`position = max + 1`). Un-approving clears `position`.
   - Drop-back inserts already-approved rows (`scene-prompt-service.ts:480`), so it appends too.
   - Reordering sends the full ordered list of approved ids to `PUT .../products/[productId]/scenes/order`. The server rejects any list that is not exactly the product's approved set.
   - At about 20 rows per product, one update per row is fine. No RPC.
4. **(spec) UI:** native HTML5 drag-and-drop, plus "Move earlier" and "Move later" buttons on each gallery photo (keyboard access, and the verify journey can drive them). No drag-and-drop library.
5. **(owner)** More than 20 approved photos shows a warning (Etsy's maximum). It never blocks. Export and Drive include every approved photo.
6. **(spec) File names** come from one pure helper, `galleryFileName(index, label, ext)`. Index 1 is always `01-main.jpg`. Later photos are `NN-<scene-label-slug>.jpg`, where the label is the Scene Preset name (`src/services/image-provider-adapter.ts:62`). Drop-back photos have no scene name stored (`preset_key = "external_i2i_upload"`), so they get `NN-photo.jpg`. The ZIP and Drive use the same names.

### C. Google Drive through the Operator's Apps Script

1. **(owner)** No Google sign-in and no OAuth. The Operator's existing Apps Script webhook template (`src/lib/export/google-apps-script-template.ts`) gets a v4. For each product it creates a Drive folder, saves the photos into it in gallery order, and writes the folder link into the sheet.
2. **(spec) Signed links are new.** Google's servers cannot use the Operator's session cookie, so ticket 09 adds HMAC-signed, short-lived (30 min) read links to the existing storage route: `/api/storage/<key>?exp=<unix>&sig=<hex>`.
   - The secret comes from a new server env var, `STORAGE_LINK_SECRET`. The owner must set it in Vercel.
   - A bad or expired signature returns 404, the same as for a non-member.
   - With the secret unset, signing is off. The app then sends no photo fields, and the sync works as it does today.
   - No new dependency (`node:crypto`).
3. **(owner)** Backward compatibility. v3 scripts read only named fields (`formatItemRow`, template `:274-304`), so new payload fields (`payload_version`, `photo_folder`, `photos[]`, `alt_texts`) are ignored and v3 keeps writing its 13 columns.
4. **(spec) v4 script behavior:**
   - The sheet row is written first. Drive work after it cannot lose the row.
   - Folders: root `Etsy Listing Studio Photos` → shop name → `<NNN>-<slug>`. The root folder id is cached in `PropertiesService`.
   - Each Drive file stores its Scene Variant id in its description. A re-sync renames moved files, fetches only new photos (`UrlFetchApp.fetchAll`) and trashes files no longer in the gallery. Trashed files stay recoverable for 30 days.
   - The script writes a "Photos (Drive)" link in column 14.
   - `doGet` reports `version: 4`. The app's connection test reads it, and the Sheets page tells v3 users to update.
   - A one-time `authorizeDrive()` function grants the Drive permission.
5. **(spec) Time budget.** When photos are included, the app sends at most 5 products per webhook POST, with a 120 s timeout. The Sheets route sets `maxDuration = 300`. Apps Script's own limit is 6 minutes per call.
6. **(spec) Header upgrade.** v3's `ensureHeaderRow` writes headers only on an empty sheet (template `:218-246`). v4 adds any missing header cells to the right of the existing ones and never moves a column.
7. **(owner)** The Operator updates their script once. Ticket 10 holds the step-by-step update text and says where it appears in the app (Sheets & Export → `View Apps Script` modal).

### D. Sheets: approved listings only

1. **(owner)** Only products with an approved Listing Draft are sent. **(spec)** The eligibility rule is a pure function, `isSheetEligible`: an approved draft exists and its title is not empty. Product `status` alone does not count, because `status` stays `approved` after the draft is edited back to `needs_review` (`drafts/[draftId]/route.ts:56-64`).
2. **(spec) Single sync** of an ineligible product returns 400: "Approve this listing in Studio before sending it to Google Sheets." **Batch sync** skips ineligible products, reports them as `skipped`, and never POSTs an empty batch.
3. **(spec) Pending** means eligible and `last_synced_at is null`. The Sheets page button sends approved rows only.
4. **(owner)** The row updates when an approved listing changes. **(spec)** This needs no schema change. The server sets `last_synced_at = null` and returns `sheetResync: true` when:
   - a draft is approved for a product that had been synced before, or
   - `quotation_price` changes on a product that has an approved draft and had been synced before.

   The client (Studio, Catalog) then calls the existing `POST /export/sheets { productId }` once, in the background, and shows the result in a toast. If that call fails, the row stays pending on the Sheets page.
5. **(spec)** Editing an approved draft forces re-approval (existing rule). Nothing is sent until the Operator re-approves, so unreviewed text never reaches the sheet.

### F. Alt text

1. **(owner)** Each approved photo in Studio gets one editable box, max 250 characters (Etsy's limit). The default comes from a template, not from AI, so AI and credit cost do not change.
2. **(owner + spec)** Stored as `scene_variants.alt_text text null` with `check (char_length(alt_text) <= 250)`. It is added in the **same migration** as `position` (ticket 01). One migration covers both.
3. **(spec) Meaning:**
   - `null` = use the template default. The default is computed when read, so it follows title edits.
   - `''` = the Operator chose blank, so Etsy fills it with its own AI.
   - Any other text is used as written.
   - `resolveAltText` in `src/lib/domain/alt-text.ts` applies this everywhere.
4. **(spec) Template:**
   - `"<listing title> – <scene label>"`, cut at a word boundary to 250 characters.
   - Listing title = the approved draft title, else the latest draft title, else the Source Product title.
   - Scene label = the Scene Preset name. For drop-backs or unknown presets it is `main photo` for position 1 and `photo N` after that.
5. **(owner)** Alt text goes into the export `.xlsx` (paired with each photo) and into Google Sheets as a **new last column** (`Alt Texts`, column 15, one `NN: text` line per photo), so existing columns do not shift.

### Cross-cutting

- **Migration rules.** Ticket 01 is the only schema change.
  - Never run it in parallel with other schema work.
  - Additive only.
  - Apply it locally with `corepack pnpm db:migrate:local`.
  - Apply it to production with `npx supabase db push` **before** merging any code that reads `position` or `alt_text` (tickets 02 and later).
  - It adds no SQL functions, so `tests/unit/sql-security-guardrails.test.ts` needs no new entry. RLS is unchanged: the `scene_variants_all` policy (`core_schema.sql:240`) covers the new columns.
- **Verification uses local Supabase only.** Never `.env.local`, which points at production Supabase and the real R2 bucket. The verify skill (`.claude/skills/verify-etsy-studio/`) blanks it for you.
- **Glossary.** Tickets add these terms to `GLOSSARY.md`: **Gallery Order**, **Main Photo** (02), **Alt Text** (03), **Listing Export** (04).
- **UI.** Use the existing design tokens and `ui-color-guard` rules. No hex colors. Label every new field.

## Out of scope

- **Suggested price (P05):** parked by the owner.
- **Materials field (P06):** Etsy removed it in March 2026.
- **Seller-policy check and wording (P08):** dropped by the owner.
- Other P06 extras (primary color, dimensions) and AI-written alt text.
- The two other in-memory ZIP routes from P19: `scenes/download` and `scene-prompts/batch-download`.
- Linking "Open Google Sheets" to the Operator's actual sheet (P11 extra; it needs the script to report its URL).
- Re-syncing automatically after a photo reorder or an alt-text edit. The Operator clicks `Sync`.
- Syncing unapproved drafts behind a toggle.

## Testing Seams

| Seam | Where | Tickets |
| --- | --- | --- |
| Pure domain helpers (red first) | new `src/lib/domain/photo-order.ts`, `src/lib/domain/alt-text.ts`; `isSheetEligible` and the resync decision in `google-sheets-sync-service.ts` | 02, 03, 05, 06 |
| Browser export builder with injected fetch and XLSX writer | new `src/lib/export/listing-export.ts`; unzip the result with JSZip in the test | 04, 07 |
| JPEG metadata scan (no `sharp`) | new `src/lib/jpeg-metadata.ts`; clean input made by `sanitizeImageBuffer` in a Node test | 04 |
| Service functions with a mocked `Db` | `tests/unit/google-sheets-sync-service.test.ts` pattern | 05, 06, 10, 11 |
| Route handlers called with a `Request` | `tests/unit/storage-route.test.ts` pattern | 09 |
| Integration on local Supabase | `tests/integration/scene-api-routes.test.ts`, `export-api-routes.test.ts`, `sheets-batch-sync.test.ts` | 01, 02, 03, 04, 05, 06 |
| Apps Script sandbox (new) | run the template string in `node:vm` with fake `SpreadsheetApp`, `DriveApp`, `UrlFetchApp`, `ContentService`, `LockService`, `PropertiesService` (new `tests/helpers/apps-script-sandbox.ts`). Freeze today's v3 template as a fixture to prove backward compatibility. | 10, 11 |
| Verify journey (UI) | `.claude/skills/verify-etsy-studio/features/studio-approve-export.md` + `scripts/journeys/studio-approve-export.mjs` | 02, 03, 04, 07 |

## Ticket list

| # | Ticket | Blocked by | Proposal |
| --- | --- | --- | --- |
| 01 | Add `position` and `alt_text` to Scene Variants (one migration) | none | P03, P06 |
| 02 | Studio: drag approved photos into Gallery Order with a Main Photo | 01 | P03 |
| 03 | Studio: alt-text box per approved photo with a template default | 01, 02 | P06 |
| 04 | Browser-built Listing Export for one product (`listing.xlsx` + ordered images) | 03, 06 | P19, P03, P06 |
| 05 | Sheets: send only approved listings, never empty rows | none | P11 |
| 06 | Sheets: re-sync an approved row on re-approve and price change | 05 | P11 |
| 07 | Batch Listing Export from Catalog selection and the Sheets page | 04 | P19 |
| 08 | Retire the server listing-pack routes | 07 | P19 |
| 09 | Signed, short-lived storage links for the Apps Script | none | C |
| 10 | Apps Script v4: Drive photo folders + Drive link column | 02, 07, 09 | C |
| 11 | Sheets: alt texts as the new last column | 03, 10 | P06 |

Edges (from the "Blocked by" column):
- 01 → 02 → 03 → 04 → 07 → 08: the main export chain.
- 05 → 06 → 04: the Sheets track. 06 comes before 04 because both edit `copywriter-pane.tsx`.
- 02, 07, 09 → 10: 10 needs Gallery Order and signed links. It also waits for 07 because both edit `sheets-client.tsx`.
- 03, 10 → 11.

Run in parallel: 01, 05 and 09 at the start. Every other edge is either a real dependency or a shared file. Shared files are listed in each ticket and in the context map:
- `scene-studio-pane.tsx`: 02, 03
- `copywriter-pane.tsx`: 06, 04
- `catalog-client.tsx`: 06, 07
- `sheets-client.tsx`: 05, 07, 10
- `google-sheets-sync-service.ts`: 05, 06, 10, 11
- the Apps Script template: 10, 11
- the verify journey: 02, 03, 04, 07

**Release note for the owner:** ship 10 and 11 in the same release, and tell Operators to update their script only after both are live. That way they update once.

## Risks

- **One image over 4.5 MB.** It still fails, because each image is one function response. Scenes are re-encoded JPEG q95 (about 0.3–1.5 MB at 1024 px). A very large drop-back could pass the limit. It is reported in `export-notes.txt` and not dropped silently. Follow-up if it happens: presigned R2 GETs.
- **Browser memory.** 50 products × 6 photos × 1 MB is about 300 MB held in memory until the download. The 50-product cap keeps that bounded.
- **Apps Script quotas.** `UrlFetchApp` has a daily fetch quota (about 20,000 on consumer accounts) and a 6-minute limit per call. The script skips photos already in Drive, so re-syncs stay cheap.

## Open questions (could not be settled from code)

1. **Can Google reach production `/api/storage`?** If Vercel Deployment Protection or a firewall bot challenge covers the production domain (`etsy-listing-studio-eight.vercel.app`), the Apps Script's `UrlFetchApp` calls get a challenge page instead of the image. This cannot be checked from the repo. The owner should check it in Vercel before ticket 10 ships. Ticket 10 has a manual acceptance step for it.
2. **Should export also require approved copy?** Today's export uses "approved, else latest" (`listing-pack-export-service.ts:111-112`). This spec keeps that and flags unapproved copy in `export-notes.txt`. If the owner wants export to match Sheets (approved only), it is a one-line change in ticket 04.
3. **Scene names for drop-back photos.** Drop-backs store no scene name, so their files are named `NN-photo.jpg` and their default alt text uses "photo N". Recording the slot label at drop-back time would be a separate small ticket.

## Resolved (2026-12-14)

1. **Google can reach production.** An anonymous `GET https://etsy-listing-studio-eight.vercel.app/api/storage/...` returns the app's own JSON `401 {"error":"Authentication required"}`, not a Vercel protection or challenge page. Keep the manual step in ticket 10 anyway.
2. **Export keeps today's rule** (approved, else latest, with unapproved copy flagged in `export-notes.txt`). Sheets is approved-only.
3. **Drop-back scene names:** accepted as `NN-photo.jpg` / "photo N" for now. A separate small ticket can record the slot label later.
