# 03: EtsyListingStudioCodex Reusability & Bulk Extension Architecture Audit

## Executive Summary

An inspection of the primary source repository at [`EtsyListingStudioCodex`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex) shows a clean boundary between **pure domain logic** (data contracts, deterministic copywriting validation, Sharp contact-sheet compositing, item-number formatting, and the 13-column Google Sheets sync protocol) and **local Windows filesystem storage** (`.etsy-studio.local.json`, per-folder `metadata.json` / `.etsy-studio.json` sidecars, file-backed job queues, and local `agy.exe` child-process spawning).

1. **Port Directly (~95% unchanged)**: [`lib/contracts.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts), [`lib/evidence-sheet.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts) (adapted from file paths to `Buffer` inputs), [`lib/google-apps-script-template.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/google-apps-script-template.ts), default voice/SEO rules in [`lib/workspace-settings.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/workspace-settings.ts), item-numbering helpers in [`lib/product-store.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts), and the Etsy copywriting system instructions in [`.agents/skills/process-etsy-jobs/SKILL.md`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/.agents/skills/process-etsy-jobs/SKILL.md).
2. **Replace with Supabase Multi-Tenant Layer**: [`lib/fs-utils.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/fs-utils.ts), [`lib/local-config.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/local-config.ts), the directory-scanning/sidecar CRUD in [`lib/product-store.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts), file-moving state transitions in [`lib/job-store.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts), and `agy.exe` process management in [`lib/worker-process.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/worker-process.ts) map cleanly to Supabase Postgres tables (`workspaces`, `shop_profiles`, `source_products`, `product_images`, `scene_variants`, `listing_drafts`, `jobs`) and Supabase Storage buckets.
3. **Chrome Extension Upgrade**: The existing MV3 extension ([`extension/background.js`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/background.js), [`extension/content.js`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/content.js), [`extension/popup.js`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/popup.js)) already solves AliExpress DOM classification, Shadow DOM description extraction, and `desc.htm` / `fourier` XHR interception, but operates only on a single active tab against `localhost`. It can be upgraded to support a **Bulk Harvest Queue**, an **in-page 1-click floating pill**, and **automatic cloud auth discovery** while preserving its proven scraping core.

---

## 1. Port Directly (Pure Domain Logic)

### 1.1 Module-by-Module Reusability Inventory

| Source File & Lines | Pure Domain Symbols / Logic | Porting Action for `EtsyFullStack` |
| :--- | :--- | :--- |
| [`lib/contracts.ts#L1-L447`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L1-L447) | `STUDIO_SCHEMA_VERSION`, `ImageRole`, `JobStatus`, `ReviewStatus`, `EvidenceKind`, `JOB_PROGRESS_MILESTONES`, `ListingEvidenceV1`, `ListingWarningV1`, `ListingValidationIssueV1`, `CopywritingResultDraftV1`, `CopywritingResultV1`, `WorkspaceCopywritingSettingsV1`, [`getActiveJobForProduct`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L159-L175), `BUYER_COPY_BANNED_PATTERNS`, [`validateCopywritingDraft`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L317-L447) | **Copy directly** into `src/lib/domain/contracts.ts`. Drop only `LocalStudioConfigV1` (`L298-L302`) which tracks local filesystem roots. Extend `BUYER_COPY_BANNED_PATTERNS` to accept per-Shop-Profile custom banned phrases from `shop_profiles.banned_language`. |
| [`lib/evidence-sheet.ts#L1-L95`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L1-L95) | [`prepareEvidenceSheet`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L9-L95): 48-image prioritization (`referenceImage` first, then `description -> main -> variation`), 6-column `220px` tile grid compositing via `sharp`, and `contact-sheet.json` index generation. | **Port core Sharp pipeline directly** into `src/lib/vision/evidence-sheet.ts`. Replace `readFile(resolveExistingInside(...))` and `.toFile(sheetPath)` with `Buffer` inputs/outputs fetched from Supabase Storage (`source-images` bucket). |
| [`lib/google-apps-script-template.ts#L1-L368`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/google-apps-script-template.ts#L1-L368) & [`scripts/google-sheets-apps-script.js#L1-L388`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/scripts/google-sheets-apps-script.js#L1-L388) | `GOOGLE_APPS_SCRIPT_TEMPLATE`: Apps Script v3 webhook (`doPost`, `doGet`, `SCHEMA_COLUMNS`, `getOrCreateSheetForShop`, `syncSingleItem`, `applyRowValidation`, `sortSheetByItemNumber`). | **Copy verbatim** into `src/lib/export/google-apps-script-template.ts` so Operators can copy-paste the exact v3 Apps Script from the Shop Profile settings UI. |
| [`app/api/local/export/google-sheets/route.ts#L58-L137`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/app/api/local/export/google-sheets/route.ts#L58-L137) | 13-column webhook payload assembly (`itemPayload`, `exportPayload`) and 20-second `AbortController` webhook POST. | **Extract pure payload builder** (`buildGoogleSheetsSyncPayload`) into `src/lib/export/google-sheets-sync.ts` and call it from the cloud export API route. |
| [`lib/workspace-settings.ts#L11-L34`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/workspace-settings.ts#L11-L34) | [`defaultCopywritingSettings`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/workspace-settings.ts#L11-L34) and `cleanText` (`L40-L42`): Default `voice`, `description_structure`, `formatting_rules`, `seo_rules`, `banned_language`, and `policy_footer`. | **Port directly** as the default column seed / fallback builder for `shop_profiles`. |
| [`lib/product-store.ts#L140-L168`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L140-L168) & [`scripts/renumber-folders.ts#L19-L37`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/scripts/renumber-folders.ts#L19-L37) | [`extractItemNumber`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L140-L161) (parses `[001]`, `(001)`, `item_001` while ignoring dimension prefixes like `12-inch`), [`formatItemNumber`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L163-L168) (zero-pads to 3 digits), and [`cleanSlug`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/scripts/renumber-folders.ts#L19-L37). | **Copy directly** into `src/lib/domain/item-numbering.ts` to format sequential `item_number` values per Workspace / Shop Profile. |
| [`lib/job-store.ts#L449-L525`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts#L449-L525) | [`listingText`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts#L449-L473) (plain-text export formatter) and targeted-tweak field merge logic (`L489-L525`, reusing parent `evidence`, `inspected_images`, `conflicts`, `omitted_fields`, `warnings` while replacing only selected `title`/`description`/`tags`/`category` fields). | **Port directly** into `src/lib/copywriting/draft-merger.ts`. |
| [`.agents/skills/process-etsy-jobs/SKILL.md`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/.agents/skills/process-etsy-jobs/SKILL.md) & [`references/etsy-search-copywriting.md`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/.agents/skills/process-etsy-jobs/references/etsy-search-copywriting.md) | Vision-led copywriting instructions, `EvidenceKind` classification rules, zero-hallucination constraints, and Etsy Seller Handbook SEO rules. | **Port directly** into `src/lib/copywriting/prompts.ts` as the system prompt for cloud LLM copywriting jobs. |

---

### 1.2 How `evidence-sheet.ts` Composites Product Images via `sharp`

In [`lib/evidence-sheet.ts#L9-L95`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L9-L95), [`prepareEvidenceSheet(root, jobId)`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L9-L95) reduces token cost and latency for multimodal LLM vision inspection by packing up to 48 supplier images into a single numbered contact sheet:

1. **Disables Sharp Cache**: Calls `sharp.cache(false)` ([`L7`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L7)) to avoid memory bloat or file locks during batch runs.
2. **Selects & Sorts up to 48 Images** ([`L11-L19`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L11-L19)):
   - Filters to images where `image.exists === true`.
   - Places the Operator's chosen `referenceImage` at index `0` (`if (a.relativePath === context.product.referenceImage) return -1`).
   - Sorts remaining images by role priority: **`description` (`0`) -> `main` (`1`) -> `variation` (`2`)** (since AliExpress description images often contain printed dimension diagrams and material callouts), breaking ties by `a.index - b.index`.
   - Slices to `.slice(0, 48)`.
3. **Renders Individual Tiles** ([`L21-L53`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L21-L53)):
   - Grid geometry: `tileSize = 220`, `columns = 6`, `rows = Math.max(1, Math.ceil(images.length / 6))`.
   - Each image buffer is auto-oriented (`.rotate()`), resized to `208x208` (`tileSize - 12`) using `fit: "contain"` and warm neutral background `#f7f4ed`, flattened (`.flatten({ background: "#f7f4ed" })`), and encoded as JPEG (`quality: 78`).
   - Tile coordinates add a `6px` inset border: `left: (position % 6) * 220 + 6` and `top: Math.floor(position / 6) * 220 + 6`.
   - Builds a parallel `index` array recording `{ position: position + 1, relative_path, role, reference }`.
4. **Composites Contact Sheet Canvas** ([`L63-L80`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L63-L80)):
   - Creates a blank RGB canvas (`width: columns * 220`, `height: rows * 220`, `channels: 3`, `background: "#e8e1d6"`), composites all tiles in one pass, and outputs JPEG at `quality: 82` alongside `contact-sheet.json`.

---

### 1.3 How `contracts.ts` Enforces Zero-Fluff, Evidence-Backed Copywriting

[`validateCopywritingDraft(value: unknown)`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L317-L447) in [`lib/contracts.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts) combined with [`completeJob()`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts#L527-L544) in [`lib/job-store.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts) enforces deterministic quality gates before a Listing Draft version can be persisted:

1. **Title Constraints** ([`L342-L366`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L342-L366)):
   - Non-empty (`missing_title`, `blocking`).
   - Hard Etsy ceiling: `title.length > 140` (`title_too_long`, `blocking`).
   - Readability guardrail: word count via `title.match(/[A-Za-z0-9]+/g)?.length > 15` emits a non-blocking `title_wordy` `warning`.
2. **Zero-Fluff & Anti-Leakage Regex Guardrails on Description** ([`L304-L315`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L304-L315), [`L368-L387`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L368-L387)):
   - Rejects AI meta-commentary and supplier-evidence leakage (`source_attribution_in_copy`, `blocking`):
     `/\b(according to supplier specifications|supplier specifications|supplier metadata|source evidence says|source evidence|listed as|not provided|intentionally omitted)\b/i`
   - Rejects raw AliExpress negative/non-selling spec dumps (`non_selling_supplier_field_in_copy`, `blocking`):
     `/\b(not customized|is customized:\s*no|customization:\s*no|folded:\s*no|with rollers:\s*no|no high-concerned chemical|high-concerned chemical:\s*none|hign-concerned chemical:\s*none)\b/i`
   - Forces the AI to place caveats, conflicts, and missing specs exclusively into structured sidecar arrays (`evidence`, `conflicts`, `omitted_fields`, `warnings`) rather than polluting buyer-facing copy.
3. **Tag & Taxonomy Guardrails** ([`L389-L435`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L389-L435)):
   - Category required (`missing_category`, `blocking`).
   - Tags count between `1` (`missing_tags`, `blocking`) and `13` (`too_many_tags`, `blocking`).
   - Per-tag character limit: `tag.length > 20` (`tag_too_long`, `blocking`).
   - Case-insensitive deduplication via `tag.toLocaleLowerCase()` (`duplicate_tag`, `blocking`).
4. **Manual Price Protection & Blocking Warning Gate** ([`L437-L444`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/contracts.ts#L437-L444), [`lib/job-store.ts#L527-L544`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts#L527-L544)):
   - Requires `listing.price === null` (`price_must_be_manual`, `blocking`).
   - Any `blocking` issue in `validationIssues` OR any `warning` with `severity === "blocking"` throws an error in `completeJob()`, preventing invalid drafts from saving.

---

## 2. Replace with Supabase Multi-Tenant Layer

### 2.1 Local Filesystem Coupling Audit

Every stateful module in `EtsyListingStudioCodex` is currently coupled to a single Windows folder (`root`):

- **[`lib/local-config.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/local-config.ts#L10-L100) & [`lib/api-utils.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/api-utils.ts#L10-L16)**: Stores active directory path in `.etsy-studio.local.json` at `process.cwd()` and spawns `powershell.exe` `System.Windows.Forms.FolderBrowserDialog` (`pickWindowsFolder()`, [`L77-L100`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/local-config.ts#L77-L100)).
- **[`lib/fs-utils.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/fs-utils.ts#L13-L89)**: Provides `realpath` path-traversal guards (`resolveExistingInside`, `resolvePlannedInside`) and OneDrive-aware atomic file renames (`writeJsonAtomic` with 5-attempt exponential backoff on `EPERM`/`EBUSY`/`EACCES`, [`L55-L85`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/fs-utils.ts#L55-L85)).
- **[`lib/product-store.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L93-L830)**: Recursively walks disk directories looking for `metadata.json` (`collectProductDirectories`, [`L93-L111`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L93-L111)), maintains an in-memory `productDirectoryIndex` map ([`L501`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L501)), stores mutable product state in `<productDir>/.etsy-studio.json`, checks `<productDir>/edited|edited_images|outputs` on disk for `edited_photos_ready` ([`L129-L138`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L129-L138)), and soft-deletes products by `fs.rename`-ing folders into `.etsy-listing-studio/trash/<timestamp>--<instanceId>--<slug>` ([`L712-L776`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L712-L776)).
- **[`lib/job-store.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts#L40-L642)**: Implements a file-based state machine by moving `<jobId>.json` across `.etsy-listing-studio/jobs/{queued,processing,completed,failed,cancelled}/` via `fs.rename` (`transitionJob`, [`L218-L229`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts#L218-L229)) and writes versioned outputs to `<productDir>/studio_outputs/copywriting/v0001/{listing.json,review.json,listing.txt}` ([`L612-L622`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts#L612-L622)).
- **[`lib/worker-process.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/worker-process.ts#L70-L454)**: Locates a local `agy.exe` binary on Windows (`findAgyExecutable`, [`L70-L149`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/worker-process.ts#L70-L149)), spawns `agy.exe -p "Process queued Etsy jobs" --dangerously-skip-permissions`, manages `.etsy-listing-studio/worker.lock`, and kills processes via `taskkill.exe`.

---

### 2.2 Mapping to Supabase Postgres Tables

| Legacy Artifact (`EtsyListingStudioCodex`) | Target Supabase Table | Key Columns & Relational Mapping |
| :--- | :--- | :--- |
| `.etsy-studio.local.json` (`active_root`, `recent_roots`) in [`lib/local-config.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/local-config.ts) | `workspaces` & `workspace_members` | `id (uuid PK)`, `name`, `slug`, `owner_id (uuid FK -> auth.users)`, `created_at`, `updated_at`. Enforces multi-tenant RLS boundary (`workspace_id`). |
| `.etsy-listing-studio/settings/copywriting.json` in [`lib/workspace-settings.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/workspace-settings.ts#L36-L123) | `shop_profiles` | `id (uuid PK)`, `workspace_id (uuid FK)`, `shop_name`, `tagline`, `brand_profile`, `voice`, `description_structure`, `formatting_rules`, `seo_rules`, `banned_language`, `policy_footer`, `require_policy_footer (bool)`, `google_sheets_webhook_url`, `target_sheet_tab`, `next_item_number (int default 1)`. Supports multiple Etsy storefronts per Workspace. |
| `<productDir>/metadata.json` + `<productDir>/.etsy-studio.json` + `.etsy-listing-studio/trash/*/trash.json` in [`lib/product-store.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L18-L94) | `source_products` | `id (uuid PK)` (replaces `instance_id`), `workspace_id (uuid FK)`, `shop_profile_id (uuid FK)`, `item_number (int)`, `slug`, `source_key (text, indexed: domain:product_id)`, `source_url`, `source_product_id`, `source_domain`, `title`, `supplier_price`, `quotation_price`, `description_text`, `specs (jsonb)`, `metadata_hash (text)`, `reference_image_id (uuid nullable)`, `selected (bool)`, `rejected (bool)`, `published (bool)`, `notes (text)`, `trashed_at (timestamptz nullable)` (replaces folder renames to `.etsy-listing-studio/trash/`). |
| `metadata.json` (`main_images`, `variation_images`, `description_images`) + `ProductImageV1` in [`lib/product-store.ts#L322-L375`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L322-L375) | `product_images` | `id (uuid PK)`, `workspace_id (uuid FK)`, `source_product_id (uuid FK -> source_products.id ON DELETE CASCADE)`, `role ('main' \| 'variation' \| 'description')`, `sort_index (int)`, `storage_path (text)`, `source_url (text)`, `alt (text)`, `variation_title (text)`, `detected_specs (jsonb nullable)`, `width (int)`, `height (int)`. |
| `<productDir>/edited\|edited_images\|outputs` check (`checkEditedPhotosReady` in [`lib/product-store.ts#L129-L138`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L129-L138)) | `scene_variants` | `id (uuid PK)`, `workspace_id (uuid FK)`, `source_product_id (uuid FK)`, `source_image_id (uuid FK -> product_images.id)`, `provider ('openai' \| 'nanobanana')`, `prompt (text)`, `raw_storage_path (text)`, `sanitized_storage_path (text nullable)`, `status ('queued' \| 'processing' \| 'completed' \| 'failed')`, `approved (bool default false)`, `metadata_stripped (bool default false)`. `edited_photos_ready` becomes a SQL check: `EXISTS (SELECT 1 FROM scene_variants WHERE source_product_id = p.id AND approved = true)`. |
| `<productDir>/studio_outputs/copywriting/vXXXX/{listing.json,review.json,listing.txt}` in [`lib/job-store.ts#L556-L622`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts#L556-L622) | `listing_drafts` | `id (uuid PK)` (replaces `result_id`), `workspace_id (uuid FK)`, `source_product_id (uuid FK)`, `shop_profile_id (uuid FK)`, `job_id (uuid FK nullable)`, `parent_draft_id (uuid FK nullable)`, `version (int)`, `title (varchar(140))`, `description (text)`, `tags (text[])`, `category (text)`, `changed_fields (text[])`, `evidence (jsonb)` (Evidence Ledger: `ListingEvidenceV1[]`), `inspected_images (jsonb)`, `conflicts (jsonb)`, `omitted_fields (jsonb)`, `warnings (jsonb)`, `validation_issues (jsonb)`, `review_status ('needs_review' \| 'approved' \| 'rejected')`, `review_note (text)`, `metadata_hash (text)`, `created_at`, `updated_at`. Unique constraint on `(source_product_id, version)`. |
| `.etsy-listing-studio/jobs/{status}/<jobId>.json` & `.etsy-listing-studio/batches/<batchId>.json` in [`lib/job-store.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/job-store.ts) | `jobs` | `id (uuid PK)`, `workspace_id (uuid FK)`, `batch_id (uuid)`, `source_product_id (uuid FK)`, `task_kind ('copywriting.create' \| 'copywriting.tweak' \| 'scene.generate' \| 'asset.sanitize')`, `task_payload (jsonb)`, `status ('queued' \| 'processing' \| 'completed' \| 'failed' \| 'cancelled')`, `attempt (int)`, `progress_stage (text)`, `progress_percent (int)`, `progress_message (text)`, `cancel_requested_at (timestamptz)`, `started_at (timestamptz)`, `finished_at (timestamptz)`, `result_draft_id (uuid FK nullable)`, `error (text nullable)`. Claiming uses Postgres `FOR UPDATE SKIP LOCKED` via RPC instead of `fs.rename` + `worker.lock`. |

---

### 2.3 Mapping to Supabase Storage Buckets

| Legacy Disk Path | Supabase Storage Bucket | Object Path Convention & Access Policy |
| :--- | :--- | :--- |
| `<root>/<productFolder>/{main,variation,description}_images/*` + `.etsy-listing-studio/cache/thumbnails/*.webp` ([`app/api/local/images/[id]/[role]/[index]/route.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/app/api/local/images/%5Bid%5D/%5Brole%5D/%5Bindex%5D/route.ts#L84-L110)) | `source-images` (Private, RLS by `workspace_id` prefix) | `{workspace_id}/{source_product_id}/{role}/{role}_{index}.{ext}`. Use Supabase Image Transformations (`?width=400&quality=80`) or signed URLs instead of local Sharp disk thumbnail caching. |
| `.etsy-listing-studio/cache/<jobId>/contact-sheet.jpg` ([`lib/evidence-sheet.ts#L55-L74`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/evidence-sheet.ts#L55-L74)) | `evidence-sheets` (Private, ephemeral/TTL) | `{workspace_id}/{source_product_id}/{job_id}/contact-sheet.jpg` and `contact-sheet.json`. Passed to the vision LLM during copywriting synthesis and persisted for auditability. |
| `<root>/<productFolder>/edited_images/*` ([`lib/product-store.ts#L129-L138`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/lib/product-store.ts#L129-L138)) | `scene-variants` (Private, RLS by `workspace_id` prefix) | Raw AI outputs at `{workspace_id}/{source_product_id}/raw/{variant_id}.png` and clean re-encoded Sanitized Assets (stripped of EXIF/XMP/IPTC/C2PA/JUMBF) at `{workspace_id}/{source_product_id}/sanitized/{variant_id}.jpg`. |

---

### 2.4 API Route Migration Map (`app/api/local/*` -> Multi-Tenant Cloud Routes)

- `POST /api/local/ingest-product` ([`route.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/app/api/local/ingest-product/route.ts)) -> `POST /api/workspaces/[workspaceId]/products/ingest`: Authenticates Operator session (or Extension Bearer token), downloads supplier images concurrently (`Promise.allSettled` with concurrency limit 6 instead of sequential `for` loops at [`L141-L196`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/app/api/local/ingest-product/route.ts#L141-L196)), uploads buffers to `source-images` bucket, and inserts `source_products` + `product_images` rows inside a single transaction.
- `POST /api/local/export/google-sheets` ([`route.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/app/api/local/export/google-sheets/route.ts)) -> `POST /api/workspaces/[workspaceId]/export/google-sheets`: Reads `source_products`, latest approved `listing_drafts`, `scene_variants` readiness, and `shop_profiles.google_sheets_webhook_url`, assigns missing `item_number`s atomically via `shop_profiles.next_item_number`, and posts the identical 13-column payload to the Google Apps Script webhook.
- `POST /api/local/jobs` & `/api/local/jobs/run` ([`route.ts`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/app/api/local/jobs/route.ts)) -> `POST /api/workspaces/[workspaceId]/jobs`: Enqueues `jobs` rows in Postgres and triggers server-side execution (calling the vision/copywriting LLM with the Sharp contact sheet and validating with `validateCopywritingDraft` before inserting into `listing_drafts`), streaming live progress to the UI via Supabase Realtime on `jobs`.

---

## 3. Chrome Extension Upgrade Blueprint

### 3.1 How the Current Extension Works (Primary Source Analysis)

1. **Manifest (`extension/manifest.json`)**:
   - Manifest V3 ([`manifest.json#L1-L42`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/manifest.json#L1-L42)) with permissions `["activeTab", "storage", "scripting", "webRequest", "tabs"]` and host permissions for `localhost`, `127.0.0.1`, `*.alicdn.com`, `*.aliexpress-media.com`, `*.aliexpress.com`, and `*.aliexpress.us`.
2. **XHR Description Interceptor (`extension/background.js`)**:
   - Listens to `chrome.webRequest.onCompleted` ([`background.js#L35-L179`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/background.js#L35-L179)) for URLs matching `*desc*`, `*description*`, and `*://fourier.aliexpress.com/*`.
   - **Fourier Unwrapping** ([`L44-L52`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/background.js#L44-L52)): When AliExpress wraps description requests through `fourier.aliexpress.com`, `background.js` extracts and URI-decodes `parsedUrl.searchParams.get('url')`.
   - **Domain Allowlist & Re-fetch** ([`L55-L115`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/background.js#L55-L115)): Validates that `realDescUrl` is on an allowed AliExpress/AliCDN domain and contains `desc.htm`, `descriptionModule`, `/desc/`, or `description`, then `fetch()`es the HTML with an AliExpress `Referer` header.
   - **Regex Image Extraction & Session Caching** ([`L120-L156`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/background.js#L120-L156)): Extracts all `alicdn.com` and `aliexpress-media.com` image URLs via regex (`/(?:https?:)?\/\/[^\s"'<>]*?(?:alicdn\.com|aliexpress-media\.com)[^\s"'<>]*?(?:\.(?:jpg|png|jpeg|webp)|\/kf\/[a-zA-Z0-9_-]+)[^\s"'<>]*/gi`), strips size suffixes (`_\d+x\d+[^.]*\.(jpg|png|jpeg|webp)` and `_.webp$`), and stores them in `chrome.storage.session` under key `desc_${tabId}` paired with `cleanTabUrl`.
3. **DOM Scraper & Lazy-Load Scroller (`extension/content.js`)**:
   - **Image Classification by Ancestor Class Chain** ([`content.js#L41-L53`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/content.js#L41-L53), [`L166-L238`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/content.js#L166-L238)): Walks up 12 parent elements (`getParentClassChain(img, 12)`), filters out non-product containers (`SKIP_CLASSES` such as `card-out-wrapper`, `slider-card`, `recently-view`, `footer`, plus `review`/`feedback`/`comment`/`avatar` ancestors), and buckets product images (`/S[a-zA-Z0-9]{30,35}/` or `/kf/`) into:
     - `MAIN_CLASSES`: `["image-view-v2--wrap", "slider--img", "magnifier--wrap"]`
     - `VARIATION_CLASSES`: `["sku-item--image", "sku-item--skus", "sku-item--box"]` (preserving `alt` and `title` option names)
     - `DESCRIPTION_CLASSES`: `["detail-desc-decorate-richtext", "product-description", "description--product-description"]`
   - **Specs & Shadow DOM Text Extraction** ([`L240-L308`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/content.js#L240-L308)): Extracts key-value specs from `[class*="specification--prop--"], .product-prop` and recursively traverses open `shadowRoot` nodes (`getDeepTextContent`) inside `#product-description` while stripping `STYLE`/`SCRIPT` tags and `window.adminAccountId` leakage.
   - **Lazy-Load Fallback Scroller** ([`L79-L107`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/content.js#L79-L107)): `loadDescriptionImages()` scrolls `#product-description` into view (`waitFor(900)`) and steps through scroll ratios `[0.55, 0.7, 0.85, 1]` (`waitFor(800)` each) until description images populate, then restores scroll position.
4. **Popup Orchestration (`extension/popup.js`)**:
   - Currently runs all orchestration inside the popup DOM ([`popup.js#L286-L436`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/popup.js#L286-L436)). **Critical limitation**: If the Operator closes the popup or switches tabs, execution halts immediately, and only one active tab can be harvested at a time.

---

### 3.2 Upgrade (a): Bulk Harvest Queue Architecture (`background.js` + `content.js`)

To process an ordered list of pasted AliExpress URLs sequentially in background tabs without requiring the popup to stay open, all queue orchestration must move from `popup.js` into the MV3 service worker (`background.js`) backed by `chrome.storage.local` and `chrome.alarms`.

```mermaid
sequenceDiagram
    participant Popup as Popup / Floating UI
    participant BG as background.js (Service Worker)
    participant Store as chrome.storage.local + session
    participant Tab as Background Tab (content.js)
    participant Cloud as EtsyFullStack API

    Popup->>BG: ENQUEUE_BULK_URLS (urls[], workspaceId, shopProfileId)
    BG->>Store: Normalize URLs (/item/{id}.html) & save bulkQueue state
    BG->>BG: processNextQueueItem()
    loop For each queued URL
        BG->>Tab: chrome.tabs.create({ url, active: false })
        Tab-->>BG: chrome.tabs.onUpdated (status === "complete")
        BG->>Tab: executeScript(content.js) + sendMessage("harvestFullProduct")
        Tab->>Tab: Auto-scroll [0.35, 0.55, 0.75, 0.9, 1.0] & #product-description
        Tab-->>BG: webRequest.onCompleted (desc.htm / fourier XHR)
        BG->>Store: Cache parsed desc images in desc_{tabId}
        Tab-->>BG: Return DOM { title, price, specs, main, variation, domDesc }
        BG->>Store: Read & merge desc_{tabId} images
        BG->>Cloud: POST /api/workspaces/{id}/products/ingest (Bearer JWT)
        Cloud-->>BG: 200 OK ({ product, item_number })
        BG->>Tab: chrome.tabs.remove(tabId)
        BG->>Store: Mark item "completed", advance currentIndex
    end
```

#### Exact Changes Required:
1. **Persistent Queue State in `chrome.storage.local`**:
   Store `bulkHarvestQueue` in `chrome.storage.local` (not `session`, so queue progress survives browser restarts):
   ```ts
   interface BulkHarvestQueueState {
     status: "idle" | "running" | "paused" | "completed";
     workspaceId: string;
     shopProfileId: string;
     concurrency: 1; // Sequential to avoid AliExpress anti-bot / CAPTCHA triggers
     activeTabId: number | null;
     items: Array<{
       id: string;
       rawUrl: string;
       cleanUrl: string;       // Canonicalized via cleanProductSourceUrl()
       sourceProductId: string; // Extracted via /\/item\/(\d+)\.html/i
       status: "queued" | "opening_tab" | "scraping" | "uploading" | "completed" | "failed" | "skipped_duplicate";
       tabId: number | null;
       counts?: { main: number; variation: number; description: number };
       ingestedProductId?: string;
       itemNumber?: string;
       error?: string;
       startedAt?: number;
       finishedAt?: number;
     }>;
   }
   ```
2. **MV3 Service Worker Lifecycle & Watchdog (`background.js`)**:
   - Register `chrome.alarms.create("bulk-harvest-watchdog", { periodInMinutes: 0.5 })` while `status === "running"`. If Chrome suspends and wakes the service worker, or if a tab hangs for `> 45s`, the alarm handler resumes `processNextQueueItem()` or marks the timed-out item `failed`, closes its `activeTabId`, and advances.
3. **Background Tab Harvest Pipeline (`background.js` + `content.js`)**:
   - **Step 1 — Open Background Tab**: Call `chrome.tabs.create({ url: item.cleanUrl, active: false })` and record `item.tabId`.
   - **Step 2 — Wait for Hydration**: Listen to `chrome.tabs.onUpdated` for `tabId === item.tabId && changeInfo.status === "complete"`, then wait `1200ms` for client-side React/AliExpress SKU state to hydrate.
   - **Step 3 — Trigger Unified `harvestFullProduct` Action in `content.js`**:
     Add a new message handler `request.action === "harvestFullProduct"` in `content.js` that combines `loadDescriptionImages()` and `scrapePage()` with two enhancements for background tabs:
     - Since background tabs have throttled `requestAnimationFrame`, `loadDescriptionImages()` in `content.js` (`L79-L107`) should dispatch explicit `window.dispatchEvent(new Event("scroll"))` and `document.dispatchEvent(new Event("scroll"))` after each `window.scrollTo({ top: targetY, behavior: "instant" })` across `[0.35, 0.55, 0.75, 0.9, 1.0]` plus `anchor.scrollIntoView()`, forcing AliExpress's IntersectionObserver / scroll listeners to fire the `desc.htm` / `fourier` XHR request even when the tab is not focused.
     - Poll up to `4000ms` (in `500ms` increments) asking `background.js` (`get_desc_images`) whether `desc_${tabId}` has populated before returning.
   - **Step 4 — Merge & Cloud Upload in `background.js`**:
     Move the image-set deduplication and payload construction currently in [`popup.js#L367-L410`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/popup.js#L367-L410) into a shared `uploadScrapedProduct(scrapedData, tabId, tabUrl)` function inside `background.js`. POST directly to `${studioCloudUrl}/api/workspaces/${workspaceId}/products/ingest` with `Authorization: Bearer ${accessToken}`.
   - **Step 5 — Cleanup & Jittered Advance**:
     Call `await chrome.tabs.remove(tabId)` (which also triggers `chrome.tabs.onRemoved` to clean `desc_${tabId}` from `chrome.storage.session`), update `bulkHarvestQueue` in `chrome.storage.local` (which automatically updates the Popup UI via `chrome.storage.onChanged`), wait a jittered `1500ms–2800ms` cooldown, and advance to the next `queued` URL.

---

### 3.3 Upgrade (b): In-Page 1-Click Floating Pill (`content.js` + `manifest.json`)

Operators browsing AliExpress should be able to ingest a product or add it to the Bulk Harvest Queue with a single click on the page without opening the extension toolbar popup.

1. **Declarative Content Script Registration (`manifest.json`)**:
   Add a `content_scripts` entry so `content.js` mounts automatically on AliExpress item pages:
   ```json
   "content_scripts": [
     {
       "matches": [
         "*://*.aliexpress.com/item/*",
         "*://*.aliexpress.us/item/*"
       ],
       "js": ["content.js"],
       "run_at": "document_idle"
     }
   ]
   ```
2. **Shadow-DOM Isolated Floating Pill (`content.js`)**:
   - Create a fixed container `<div id="etsy-studio-pill-host">` at `bottom: 24px; right: 24px; z-index: 2147483647` and attach an open Shadow Root (`host.attachShadow({ mode: "open" })`) so AliExpress styles cannot bleed into the button.
   - Apply Minimalist Neobrutalist styling (`2px solid #0f172a` border, `4px 4px 0 #0f172a` hard shadow, `#ffffff` surface, `Plus Jakarta Sans` / `Inter` bold typography).
   - **Live Telemetry & 1-Click Action**:
     - On mount (and via a debounced `MutationObserver` on the gallery/description), display live badge counts: `Main: X · Var: Y · Desc: Z` plus the active **Shop Profile** name read from `chrome.storage.local`.
     - Clicking **"Harvest to Studio"** sends `{ action: "HARVEST_ACTIVE_TAB" }` to `background.js`, which runs the exact same `harvestFullProduct` -> XHR merge -> Cloud POST pipeline while updating the pill state live (`Idle` -> `Scrolling & Capturing...` -> `Uploading to Cloud...` -> `Saved #042 ✓`).
     - If `source_key` (`aliexpress.us:100500...`) already exists in the active Workspace, display an amber badge (`Already in Workspace (#018) — Re-import?`).

---

### 3.4 Upgrade (c): Automatic Auth Session Discovery (Zero Manual Token Copy-Paste)

Currently, [`popup.js#L61-L114`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/popup.js#L61-L114) requires the user to manually type a `serverUrl` and `userToken` (`X-User-Token` header) and probes `localhost:3000..3005` ([`L198-L217`](file:///C:/Users/Tyrone%20James%20Bacolod/OneDrive/Desktop/All%20Apps/Bacolod%20FIles/PROJECTS/EtsyListingStudioCodex/extension/popup.js#L198-L217)). For `EtsyFullStack`, the extension should discover the Operator's authenticated cloud session and active Workspace/Shop Profile automatically:

1. **Primary Push Channel — `externally_connectable` (`manifest.json`)**:
   Declare the `EtsyFullStack` web app origins in `manifest.json`:
   ```json
   "externally_connectable": {
     "matches": [
       "http://localhost:3000/*",
       "https://*.vercel.app/*"
     ]
   }
   ```
   Whenever the Operator logs in, refreshes their Supabase session, or switches their active Workspace / Shop Profile in the `EtsyFullStack` web app, the web app calls `chrome.runtime.sendMessage(EXTENSION_ID, { type: "STUDIO_AUTH_SYNC", accessToken, refreshToken, expiresAt, user, activeWorkspace, activeShopProfile })`. `background.js` verifies the sender origin and persists the session to `chrome.storage.local`.
2. **Automatic Pull Fallback — Studio Bridge Content Script / `/api/extension/session`**:
   In case the extension is installed *after* the Operator is already logged into the web app (or `EXTENSION_ID` differs across unpacked dev builds), register a lightweight content script `studio-bridge.js` matching the Studio web app origin (`run_at: "document_idle"`):
   - `studio-bridge.js` calls `fetch("/api/extension/session", { credentials: "include" })` on the Studio origin (which reads the HTTP-only / SSR Supabase Auth cookies on the server and returns `{ accessToken, refreshToken, expiresAt, operator, workspaces, activeWorkspaceId, activeShopProfileId }`) and forwards it via `chrome.runtime.sendMessage({ type: "STUDIO_AUTH_SYNC", ... })` to `background.js`.
3. **Silent Token Refresh in `background.js`**:
   Before any single-tab or Bulk Harvest Queue upload, `background.js` checks `expiresAt - Date.now() < 60_000`. If the token is near expiry, `background.js` calls `${studioCloudUrl}/api/extension/refresh` with `refreshToken` to rotate the JWT silently without interrupting a running Bulk Harvest Queue.
