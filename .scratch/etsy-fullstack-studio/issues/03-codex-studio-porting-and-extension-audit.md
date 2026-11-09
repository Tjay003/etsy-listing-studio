# 03: EtsyListingStudioCodex Reusability & Bulk Extension Architecture Audit

Type: `research`
Label: `wayfinder:research`
Status: `resolved`
Blocked by: None

## Question

Inspect the existing local repository at `C:/Users/Tyrone James Bacolod/OneDrive/Desktop/All Apps/Bacolod FIles/PROJECTS/EtsyListingStudioCodex` as a primary source and answer:

1. **Directly Reusable Modules**:
   - Which files and functions in `lib/` (e.g., `contracts.ts`, `evidence-sheet.ts`, `google-apps-script-template.ts`, `workspace-settings.ts`) and `scripts/` are pure domain logic that can be ported directly into `EtsyFullStack` with minimal changes?
   - How does `evidence-sheet.ts` currently use `sharp` to composite product images for AI vision inspection, and how does the copywriting validation in `contracts.ts` enforce zero-fluff, evidence-backed copy?
2. **Local Filesystem Modules to Replace with Supabase**:
   - Which modules in `lib/` and `app/api/` are coupled to the local Windows disk (`fs-utils.ts`, `product-store.ts`, `job-store.ts`, `local-config.ts`), and what is their clean mapping to Supabase Postgres tables (`workspaces`, `shop_profiles`, `source_products`, `product_images`, `scene_variants`, `listing_drafts`, `jobs`) and Supabase Storage buckets?
3. **Chrome Extension Bulk Harvest & Cloud Auth Upgrade**:
   - Inspect `extension/manifest.json`, `extension/background.js`, `extension/content.js`, and `extension/popup.js`. How does the extension currently scrape DOM elements and intercept AliExpress `desc.htm` / `fourier` XHR requests?
   - What exact changes are needed in `background.js` and `content.js` to support (a) a **Bulk Harvest Queue** (iterating through a list of pasted AliExpress URLs in a background tab, waiting for DOM + XHR interception, uploading to the cloud API, and advancing), (b) an **in-page 1-click floating button**, and (c) **automatic auth session discovery** from the web app without manual token copy-pasting?

## Answer

See the full citation-backed audit in [`../research/03-codex-studio-porting-and-extension-audit.md`](../research/03-codex-studio-porting-and-extension-audit.md).

### Summary of Findings

1. **Directly Reusable Domain Logic (~95% unchanged)**:
   - **`lib/contracts.ts`**: Port all data contracts (`EvidenceKind`, `ListingEvidenceV1`, `CopywritingResultDraftV1`, `CopywritingResultV1`, `JOB_PROGRESS_MILESTONES`), `getActiveJobForProduct()`, `BUYER_COPY_BANNED_PATTERNS`, and `validateCopywritingDraft()` directly. `validateCopywritingDraft()` deterministically enforces Etsy's 140-char title limit, 13-tag / 20-char-per-tag limits, case-insensitive tag deduplication, `price === null`, and blocks AI source-attribution leakage (`according to supplier specifications`, `not provided`) or non-selling supplier negatives (`not customized`, `no high-concerned chemical`).
   - **`lib/evidence-sheet.ts`**: Port the Sharp contact-sheet compositor (`prepareEvidenceSheet`), which prioritizes the selected `referenceImage` followed by `description -> main -> variation` images (up to 48), resizes each to `208x208` (`fit: "contain"`, `#f7f4ed` background), and composites a 6-column `220px` grid on an `#e8e1d6` canvas alongside a 1-based JSON index (`contact-sheet.json`). Adapt input/output from local file paths to `Buffer`s backed by Supabase Storage.
   - **`lib/google-apps-script-template.ts` & `app/api/local/export/google-sheets/route.ts`**: Port the v3 13-column interactive Google Sheets Apps Script template and webhook payload builder verbatim (multi-shop tab routing, native col-4 checkboxes, col-5 status dropdown, in-place upsert by item number, and ascending numerical sort).
   - **`lib/workspace-settings.ts`, `lib/product-store.ts`, `lib/job-store.ts`, & `.agents/skills/process-etsy-jobs/SKILL.md`**: Port `defaultCopywritingSettings()`, `extractItemNumber()`, `formatItemNumber()`, `listingText()`, targeted-tweak field merging (`completeJob` L489-L525), and the Etsy copywriting system instructions directly.

2. **Local Filesystem Modules to Replace with Supabase**:
   - Replace `.etsy-studio.local.json` (`lib/local-config.ts`) with `workspaces` and `workspace_members` (enforcing `workspace_id` RLS).
   - Replace `.etsy-listing-studio/settings/copywriting.json` (`lib/workspace-settings.ts`) with `shop_profiles` (supporting multiple Etsy storefronts per Workspace).
   - Replace per-folder `metadata.json`, `.etsy-studio.json`, and `.etsy-listing-studio/trash/` (`lib/product-store.ts`) with `source_products` (`trashed_at` soft-delete column) and `product_images` backed by the `source-images` Storage bucket.
   - Replace disk-based `edited_images` checks with `scene_variants` rows and the `scene-variants` Storage bucket.
   - Replace `studio_outputs/copywriting/vXXXX/` and `.etsy-listing-studio/jobs/{status}/*.json` (`lib/job-store.ts`, `lib/worker-process.ts`) with `listing_drafts` and `jobs` tables (using Postgres `FOR UPDATE SKIP LOCKED` and Supabase Realtime progress streaming instead of `fs.rename` and `agy.exe` lockfiles).

3. **Chrome Extension Bulk Harvest & Cloud Auth Blueprint**:
   - **Current Scraping Core**: `background.js` intercepts `chrome.webRequest.onCompleted` for `*desc*` and `fourier.aliexpress.com`, unwraps `fourier` `url` params, fetches the HTML with an AliExpress `Referer`, regex-extracts `alicdn.com`/`aliexpress-media.com` image URLs, strips size suffixes, and caches them in `chrome.storage.session` (`desc_${tabId}`). `content.js` classifies DOM `<img>` tags via a 12-level parent class chain (`MAIN_CLASSES`, `VARIATION_CLASSES`, `DESCRIPTION_CLASSES`), traverses open Shadow DOMs for description text/images, and auto-scrolls (`loadDescriptionImages`) when needed.
   - **Bulk Harvest Queue**: Move orchestration from `popup.js` into a persistent state machine in `background.js` (`chrome.storage.local` + `chrome.alarms` watchdog) that sequentially opens background tabs (`chrome.tabs.create({ url, active: false })`), triggers `harvestFullProduct` in `content.js` (dispatching explicit scroll events to trigger lazy-loaded `desc.htm` XHRs in unfocused tabs), merges DOM + XHR images, POSTs to `/api/workspaces/[workspaceId]/products/ingest`, closes the tab (`chrome.tabs.remove`), and advances after a jittered cooldown.
   - **In-Page 1-Click Floating Pill**: Declaratively inject `content.js` on `*://*.aliexpress.com/item/*` and `*://*.aliexpress.us/item/*` to mount a Shadow-DOM isolated Neobrutalist floating pill showing live `Main / Var / Desc` image counts, active Shop Profile, duplicate detection, and 1-click cloud ingestion.
   - **Automatic Auth Discovery**: Use `externally_connectable` push (`STUDIO_AUTH_SYNC`) paired with a lightweight `studio-bridge.js` content script on the web app origin that calls `/api/extension/session` (`credentials: "include"`) and syncs tokens + active Workspace/Shop Profile to `chrome.storage.local` with silent background token refresh.
