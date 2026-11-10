# 11: 13-Column Google Sheets Multi-Shop Sync & Sanitized Listing Pack ZIP Export

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** The final review, approval, and export workflow allowing an Operator to set a **`Quotation Price`**, mark a **`Source Product`** and its **`Listing Draft`** / **`Scene Variants`** as approved, sync single or batch products with 1 click to the **13-Column Google Sheet** (automatically routed to the active **`Shop Profile`** tab with native checkboxes, status dropdowns, in-place deduplication, and numerical `#ItemNumber` ordering), copy the embedded Google Apps Script v3 template from an in-app setup modal, and download a ready-to-upload **`.zip` Listing Pack** containing all approved **`Sanitized Assets`** (`0 EXIF / 0 C2PA`) plus formatted `listing.txt` / `listing.json` copy.

**Blocked by:** [09: Vision-First Zero-Fluff Copywriter & Dual-Mode Copywriting Engine Adapter (`cli_queue` + `direct_api`)](./09-vision-first-copywriter-and-dual-mode-adapter.md), [10: Image2Image Scene Studio (`gpt-image-1.5` High-Fidelity, NanoBanana & `Strict Product Lock`)](./10-image2image-scene-studio-and-provider-adapter.md)

**Status:** resolved

- [x] An Operator can enter a `Quotation Price`, approve a `Listing Draft`, and toggle `edited_photos_ready` (or have it auto-checked when at least one `Scene Variant` is approved).
- [x] Clicking **Sync to Google Sheets** (single product or batch) posts the 13-column payload (`ID`, `Title`, `Link`, `Edited Photo Ready?`, `Status`, `Category`, `Etsy Title`, `Description`, `Tags`, `Aliexpress Price`, `Quotation Price`, `Folder/Slug Name`, `Last Synced`) to the active `Shop Profile`'s webhook URL, routing to the shop's tab and maintaining numerical `#ItemNumber` order.
- [x] The **Sheets & Export** view includes a 1-click copy modal with the Google Apps Script v3 code (`google-apps-script-template.ts`) and webhook connection tester.
- [x] Clicking **Download Listing Pack (.zip)** streams a ZIP archive containing all approved `Sanitized Assets` (re-verified `0 EXIF / 0 C2PA`) alongside `listing.txt` and `listing.json`.

## Answer

Ticket 11 has been fully implemented with TDD across unit, integration, and UI layers:

1. **Google Apps Script v3 Template Port** (`src/lib/export/google-apps-script-template.ts`):
   - Ported complete v3 Apps Script webhook script with multi-shop tab routing (`getOrCreateSheetForShop`), in-place row updating (`syncSingleItem`), in-order numerical `#ItemNumber` insertion, auto-formatting, native tickboxes (`insertCheckboxes`), and native status validation dropdowns (`["Draft", "Approved", "Published", "Archived", "Rejected"]`).
   - Exported `SCHEMA_COLUMNS` and `STATUS_OPTIONS` constants.

2. **13-Column Google Sheets Sync Service** (`src/services/google-sheets-sync-service.ts`):
   - Implemented `build13ColumnPayload`: maps `source_products`, latest approved `listing_drafts`, and `scene_variants` into the exact 13-column schema (`ID`, `Title`, `Link`, `Edited Photo Ready?`, `Status`, `Category`, `Etsy Title`, `Description`, `Tags`, `Aliexpress Price`, `Quotation Price`, `Folder/Slug Name`, `Last Synced`) with automatic multi-shop tab routing keys (`shop_name`, `sheet_name`, `target_sheet`).
   - Implemented `syncProductToGoogleSheets`: posts single product payload to `shop_profiles.google_sheets_webhook_url` and timestamps `last_synced_at`.
   - Implemented `syncBatchToGoogleSheets`: groups products by active shop profiles and posts batch payloads preserving numerical order.
   - Implemented `testWebhookConnection`: validates live Apps Script webhook status (`online` check via GET/POST).

3. **Sanitized Listing Pack Export Service** (`src/services/listing-pack-export-service.ts`):
   - Implemented `formatListingText` and `formatListingJson` incorporating `Quotation Price`, Etsy SEO title, category, 13 tags, description, and Evidence Ledger.
   - Implemented `createListingPackZip`: streams a single-product ZIP containing `listing.txt`, `listing.json`, and all approved `Sanitized Assets`, re-verified via `sanitizeImageBuffer()` to guarantee `0 EXIF / 0 C2PA` (0 markers, no JUMBF/APP11, clean sRGB).
   - Implemented `createBatchListingPacksZip`: streams a master ZIP partitioned into per-product folders (`[#ItemNumber] slug/`) containing `listing.txt`, `listing.json`, `title.txt`, `description.txt`, `tags.txt`, and clean scene images.

4. **API Routes**:
   - `POST /api/workspaces/[workspaceId]/export/sheets`: single and batch Google Sheets sync with RLS workspace authentication.
   - `POST /api/workspaces/[workspaceId]/export/sheets/test`: live webhook connectivity test.
   - `GET /api/workspaces/[workspaceId]/products/[productId]/export/pack`: single listing pack ZIP download stream.
   - `POST /api/workspaces/[workspaceId]/export/batch-pack`: batch listing packs ZIP download stream.

5. **Screen 10 Sheets & Export UI** (`src/app/(app)/sheets/page.tsx` & `sheets-client.tsx`):
   - Implemented Screen 10 matching the design handoff (`Sheets.html`):
     - Shop sheet routing cards with shop initials, tab names, and connection status badges (`Connected` vs `Setup 3/4`).
     - 4-step Apps Script setup wizard with 1-click modal code viewer, copy template button, web app URL input, and connection test button.
     - Batch ZIP export card with real-time approved listing count, clean images count, and estimated payload size.
     - 13-column interactive Sheet Preview table with status chips, photo ready checkboxes, direct links, 1-click single sync, and ZIP download triggers.
     - Enabled `/sheets` in primary navigation (`nav-links.tsx`).
     - Connected Studio right-pane footer in `copywriter-pane.tsx` with quotation price persistence, draft approval, 1-click sheet sync, and ZIP pack download.
