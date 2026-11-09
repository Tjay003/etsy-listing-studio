# Specification: Etsy Full-Stack Listing Studio

Status: `ready-for-agent`
Map Reference: [Wayfinder Map: Etsy Full-Stack Listing Studio](./map.md)
Research References:
- [01: Investor Cost & Unit Economics Benchmark](./research/01-investor-unit-economics-and-api-pricing.md)
- [02: Image2Image Product Preservation & AI Metadata/C2PA Sanitization Forensics](./research/02-image2image-product-preservation-and-metadata-forensics.md)
- [03: EtsyListingStudioCodex Reusability & Bulk Extension Architecture Audit](./research/03-codex-studio-porting-and-extension-audit.md)

---

## Problem Statement

E-commerce operators and Etsy sellers sourcing physical products (such as phone cases, mugs, crafts, and accessories) from suppliers like AliExpress face four major bottlenecks when scaling across multiple shops and team members:

1. **Single-Machine Lock-In**: The previous workbench (`EtsyListingStudioCodex`) stored all product folders, images, and job queues on a single local Windows disk without user authentication, isolated tenant workspaces, or a credit/usage ledger.
2. **High-Friction Supplier Scraping**: AliExpress aggressively blocks server-side bots and scrapers (`baxia` fingerprinting, slider CAPTCHAs, and signed `fourier` description XHRs). While a browser extension bypasses bot blocks, manually opening 20–50 supplier links tab-by-tab and copying auth tokens by hand is slow and tedious.
3. **Missing or Noisy Supplier Descriptions**: Supplier listings frequently lack usable text descriptions or contain unusable factory jargon (*"high-concerned chemical: none"*, *"is customized: no"*). Operators need a vision-first copywriter that inspects the actual product photos to produce factual, zero-fluff Etsy SEO titles, descriptions, 13 tags, and categories—while running at **$0 extra API cost** via local CLI during pilot/dev and switching cleanly to direct cloud APIs in production.
4. **Supplier Photo Fatigue & Marketplace AI Metadata Scanning**: Raw supplier photos look generic across competing shops, and generating new lifestyle product scenes with naive AI tools either warps physical details (like phone camera cutouts) or embeds AI provenance metadata (`C2PA/JUMBF` `APP11`/`caBX` manifests, `EXIF`, `XMP` `trainedAlgorithmicMedia`, `IPTC`) that marketplaces scan for.

---

## Solution

Build **Etsy Listing Studio (Full-Stack)**—a multi-tenant cloud web application and upgraded Manifest V3 Chrome Extension that provides each **Operator** with an authenticated **Workspace**, a **`Credit Wallet`** (monthly allowance + credit top-ups), frictionless supplier ingestion (**`Bulk Harvest Queue`**, in-page 1-click pill, and direct image drag-and-drop), a **Vision-First Zero-Fluff Copywriter** behind a **`Copywriting Engine Adapter`** (`cli_queue` mode for $0 API spend now, 1-switch `direct_api` mode for production), a **Dual-Provider `Image Provider Adapter`** (**OpenAI `gpt-image-1.5`** with `input_fidelity: "high"` + **Google NanoBanana `gemini-2.5-flash-image`** + **`Strict Product Lock`** cutout compositing), an automatic **`Sanitized Asset` Metadata Scrubber** powered by `sharp` raw-pixel re-encoding (`0 EXIF / 0 C2PA`), and 1-click **13-Column Google Sheets Multi-Shop Sync**.

To keep cloud storage and bandwidth costs near **$0/month**, **Supabase** handles authentication and multi-tenant Postgres (RLS), scraped AliExpress supplier images are stored as **`alicdn.com` CDN URL references** in Postgres (zero bucket duplication), and all generated **`Scene Variants`**, **`Sanitized Assets`**, and direct uploads are stored in **Cloudflare R2** (`10 GB` free storage + **$0.00 egress bandwidth forever**).

---

## User Stories

### Authentication, Workspaces & Credit Wallet
1. As an **Operator**, I want to sign up, sign in, and sign out via email/password or magic link/OAuth so that my **Workspace**, **Shop Profiles**, and **Source Products** are strictly isolated from other users.
2. As an **Operator**, I want a default **Workspace** and **Shop Profile** provisioned automatically on first login so that I can start importing products immediately without setup friction.
3. As an **Operator**, I want to create and switch between multiple **Shop Profiles** inside my **Workspace** (each with its own brand voice, banned language rules, policy footer, item numbering sequence `#001`, and Google Sheets tab target) so that I can manage multiple Etsy storefronts from one account.
4. As an **Operator**, I want to see my **Workspace's `Credit Wallet`** in the top navigation bar and billing dashboard—displaying my remaining monthly credits, top-up credit balance, and an itemized usage history of every **`Scene Variant`** and **`Listing Draft`** generated—so that I always know my available capacity.
5. As an **Operator**, I want to click **"Add More Credits"** when my monthly credit allowance runs low to top up my **`Credit Wallet`** balance so that my listing operations are never blocked.
6. As a **Workspace Admin / Investor**, I want to view an **Operator Usage & Unit Economics Summary** showing total products processed, images generated by provider (`gpt-image-1.5` vs. NanoBanana), and estimated API cost vs. credits consumed.

### Supplier Product Ingestion (Chrome Extension & Web Dropzone)
7. As an **Operator**, I want the Chrome Extension to automatically detect my logged-in web app session and active **Shop Profile** (without manually copying server URLs or user tokens) so that browser scraping works with zero configuration.
8. As an **Operator** browsing an AliExpress product page, I want to see an in-page floating pill displaying live `Main / Variation / Description` image counts and a **"⚡ 1-Click Send to Studio"** button so that I can ingest a single product without opening the extension popup.
9. As an **Operator** given a list of 10–50 AliExpress links by a supplier, I want to paste the entire URL list into the **Bulk Harvest Queue** so that the Chrome Extension opens each link sequentially in a background tab, auto-scrolls to capture lazy-loaded `desc.htm` / `fourier` description images, sends the **`Source Product`** to my cloud **Workspace**, and closes the tab automatically.
10. As an **Operator** whose supplier sent raw product photos directly (without an AliExpress link), I want to drag and drop images into the Web App's **New Product Dropzone** (with optional title/notes) so that a **`Source Product`** is created in Cloudflare R2 and ready for vision copywriting and scene generation.
11. As an **Operator**, I want scraped AliExpress images to be referenced directly via their `alicdn.com` CDN URLs in Postgres rather than re-uploaded to cloud storage so that importing thousands of supplier products consumes zero storage bucket quota.

### Vision-First Zero-Fluff Copywriting (`Copywriting Engine Adapter`)
12. As an **Operator**, I want to queue copywriting for a single **`Source Product`** or a multi-product batch even when the supplier provided zero text description or noisy factory specs, knowing the system will inspect the product images directly.
13. As an **Operator**, I want the studio to automatically composite up to 48 product images (`reference` image first, then `description`, `main`, `variation`) into a numbered 6-column `sharp` contact sheet so that the vision model can read printed image facts, visual materials, and dimensions in a single pass.
14. As an **Operator** running in **`cli_queue` mode** (default for $0 API spend), I want to run `pnpm jobs -- claim-next` and `pnpm jobs -- complete` from my local AI agent CLI to process queued cloud copywriting jobs against the remote Workspace API at zero incremental API cost.
15. As a **Platform Operator** switching to **`direct_api` mode** in production (`COPYWRITING_MODE="direct_api"`), I want the server to execute the exact same vision copywriting pipeline in-process via `gemini-2.5-flash` or `gpt-4.1-mini` and deduct credits from the **`Credit Wallet`** without needing a local CLI worker.
16. As an **Operator**, I want every **`Listing Draft`** to be strictly validated against Etsy rules (`title <= 140 chars`, `1–13 unique tags <= 20 chars each`, non-empty `category`, `price === null`) and zero-fluff buyer rules (blocking phrases like *"according to supplier specifications"* or *"high-concerned chemical: none"*).
17. As an **Operator**, I want to view the structured **`Evidence Ledger`** (`supplier_fact`, `printed_image_fact`, `visual_observation`, `conflict`, `unknown`) alongside my **`Listing Draft`** so that I can verify every claim is grounded in real product evidence.
18. As an **Operator**, I want to request a **Targeted Field Tweak** (e.g., regenerating only `title` or `tags` with a custom instruction while preserving the rest of the draft and the existing **`Evidence Ledger`**) to create an immutable new version (`v2`, `v3`).

### Image2Image Product Studio & Scene Presets
19. As an **Operator** selling physical products like phone cases, I want to select a reference image from a **`Source Product`** and choose from 1-click **`Scene Presets`** (*1. Clean Studio Hero on Marble/Wood*, *2. Hand-Held Lifestyle Shot*, *3. Aesthetic Desk Flat-Lay*, *4. Warm Daily-Use Context*) or enter a custom scene prompt.
20. As an **Operator**, I want the **Image2Image Studio** to default to **OpenAI `gpt-image-1.5` (`input_fidelity: "high"`)** for maximum preservation of fine product geometry (camera cutouts, printed graphics, edges) and zero SynthID watermarks, while allowing me to switch to **Google NanoBanana (`gemini-2.5-flash-image` / `gemini-3-pro-image-preview`)** with 1 click.
21. As an **Operator** working with flat or geometrically strict products, I want a **`Strict Product Lock`** toggle that extracts the product's alpha cutout, generates the AI background scene with natural shadows, and composites the untouched original product pixels on top via `sharp.composite()` for 100% pixel-exact product fidelity.
22. As an **Operator**, I want to generate up to **4 `Scene Variants` (`1024×1024`)** per batch, compare them side-by-side with the original supplier photo, mark my favorite variants as `Approved` for the listing gallery, and discard unwanted variants.

### AI Metadata Scrubber & Sanitized Asset Export
23. As an **Operator**, I want every generated **`Scene Variant`** to be automatically scrubbed via `sharp` raw-pixel buffer decoding (`sharp(buf).rotate().toColorspace('srgb').raw().toBuffer()` → fresh container encode without `.withMetadata()`) **before** it is uploaded to Cloudflare R2 so that `EXIF`, `XMP` (`trainedAlgorithmicMedia`), `IPTC`, `ICC`, PNG `caBX`/`tEXt`/`iTXt`/`eXIf`, and JPEG/WebP `APP11` `C2PA/JUMBF` manifests are 100% eliminated.
24. As an **Operator**, I want each **`Scene Variant`** card in the UI to display a **"🛡️ Clean: 0 EXIF / 0 C2PA"** badge (with a click-to-inspect modal showing the before/after byte & chunk audit) so that I have complete confidence before uploading to Etsy.
25. As an **Operator**, I want a standalone **"Quick Metadata Cleaner"** tab where I can drag and drop any external AI or edited images to strip all provenance and metadata chunks and download clean **`Sanitized Assets`** in bulk.
26. As an **Operator**, I want to approve a **`Listing Draft`**, enter my final **`Quotation Price`**, sync the listing to my **13-Column Google Sheet** (routed automatically to the active **Shop Profile** tab with native checkboxes and status dropdowns), and download a clean ZIP bundle of the **`Sanitized Assets`**.

---

## UI / UX Specification (For Claude Design & Frontend Implementation)

### Design Direction
- **Aesthetic**: Minimalist Neobrutalism / Crisp Industrial Workbench—high-contrast `1px–2px` solid borders (`#18181b`), warm neutral paper surfaces (`#faf8f5` / `#f4f1ea`), crisp white cards (`#ffffff`), purposeful hard offset shadows (`2px 2px 0px #18181b`), zero fluffy gradients, and bold geometric typography (`Space Grotesk` / `Plus Jakarta Sans` + `JetBrains Mono` for item numbers, credit counters, and metadata badges).
- **Primary Navigation & Top Bar**:
  - **Left**: App Logo + Active **Workspace** selector + Active **Shop Profile** pill switcher (e.g., `Shop: CozyCaseStudio #042`).
  - **Center Tabs**:
    1. `📦 Catalog & Ingest` (Product grid, Bulk Harvest Queue drawer, New Product Dropzone)
    2. `✨ Listing & Scene Studio` (Split-pane workbench for the selected product)
    3. `🛡️ Metadata Cleaner` (Standalone drag-and-drop C2PA/EXIF scrubber & inspector)
    4. `📊 Sheets & Export` (13-column Google Sheets sync status, Apps Script setup wizard, batch ZIP export)
    5. `💳 Credits & Settings` (`Credit Wallet` meter, "Add More Credits" modal, Shop Profile voice/rules editor)
  - **Right**: Live **`Credit Wallet` Pill** (e.g., `⚡ 840 Credits Left` + `[+ Top Up]`) + Chrome Extension connection status dot + Operator profile menu (`Sign Out`).

### Core Screen Layouts
1. **Screen 1: Catalog & Bulk Ingest View**:
   - **Header Action Bar**: Search/filter bar (`All`, `Needs Copy`, `Scenes Ready`, `Approved`, `Published`), **"🔗 Paste AliExpress URLs (Bulk Harvest)"** button, **"📤 Upload Raw Photos"** button, and **"⚡ Batch Generate Copy & Scenes"** button.
   - **Product Table / Card Grid**: Shows `#ItemNumber` (`#001`), primary thumbnail, source title, image count badges (`Main: 6 | Var: 4 | Desc: 18`), Copywriting Status badge (`Queued` / `v1 Approved`), Scene Status badge (`4 Clean Scenes`), Quotation Price input, and 1-click `Sync to Sheet` action.
2. **Screen 2: Split-Pane Listing & Scene Studio (The Core Workbench)**:
   - **Left Pane (Visual Assets & Image2Image Studio — 55% width)**:
     - **Top Sub-Tab: `🎨 Scene Studio (Image2Image)`**:
       - Reference Image Selector strip (pick which supplier photo holds the product).
       - Provider & Fidelity Bar: Segmented toggle (`OpenAI GPT Image 1.5 [High Fidelity]` vs. `Google NanoBanana 2.5`) + **`🔒 Strict 1:1 Product Lock`** switch.
       - **1-Click `Scene Presets` Grid**: 4 visual preset cards (*Studio Marble/Wood Hero*, *Hand-Held Lifestyle*, *Aesthetic Desk Flat-Lay*, *Warm Daily Context*) + optional custom prompt textarea + `[Generate 4 Scenes (-16 Credits)]` CTA.
       - **Generated `Scene Variants` Gallery**: 2×2 grid of generated scenes. Each card features:
         - Top-left: **`🛡️ Clean: 0 EXIF / 0 C2PA`** badge (clickable to open the Forensics Audit Modal showing `C2PA/JUMBF: Stripped`, `EXIF/XMP: Stripped`, `Color Profile: Clean sRGB`).
         - Bottom action bar: `[✓ Approve for Etsy]`, `[🔍 Compare Side-by-Side]`, `[⬇️ Download Sanitized Asset]`.
     - **Bottom Sub-Tab: `📸 Source Supplier Photos`**:
       - Filterable gallery of original `main`, `variation`, and `description` images + `View 48-Tile Sharp Contact Sheet`.
   - **Right Pane (Vision-First Copywriter & Evidence Ledger — 45% width)**:
     - **Version & Mode Header**: Version selector (`v1`, `v2`), Execution badge (`CLI Queue ($0)` or `Direct Cloud API`), and `[⚡ Generate Vision Copy]` CTA.
     - **Validation Banner**: Live Etsy compliance status (`✓ Title 128/140 chars`, `✓ 13/13 Unique Tags <= 20 chars`, `✓ Zero Banned Supplier Phrases`).
     - **Structured Copy Editor**:
       - `Etsy SEO Title` (with live `140` char counter + `[Tweak Title]` micro-prompt button).
       - `Category` taxonomy path + `[Tweak]`.
       - `Buyer-Facing Description` (clean narrative + verified bullet specs, zero fluff) + `[Tweak Description]`.
       - `13 SEO Tags` (interactive chip editor showing character count per tag `<= 20`) + `[Tweak Tags]`.
     - **Collapsible `Evidence Ledger` Drawer**: Tabs for `Verified Visual Facts`, `Printed Image Facts`, `Supplier Specs`, and `Flagged Conflicts / Omitted Claims`.
     - **Sticky Footer**: `Quotation Price ($)` input + `[Approve Draft]` + `[📊 Sync to Google Sheets]` + `[📦 Download Listing Pack (.zip)]`.
3. **Screen 3: Standalone Quick Metadata Cleaner (`/scrubber`)**:
   - Large Neobrutalist drag-and-drop zone accepting PNG, JPEG, and WebP files.
   - Instant side-by-side table showing **Before Scrub** (`Detected: C2PA JUMBF APP11, XMP DigitalSourceType: trainedAlgorithmicMedia, 4.2 KB metadata`) → **After Scrub** (`0 bytes metadata, Clean sRGB Pixel Buffer`) with `[Download All Clean Images (.zip)]`.
4. **Screen 4: Credit Wallet & Usage Dashboard (`/credits`)**:
   - **3 Top Stat Cards**: `Monthly Allowance Remaining` (with progress bar), `Top-Up Credit Balance` (never expires), and `This Month's Output` (`Products Listed`, `Scenes Generated`).
   - **Credit Top-Up Packages**: 1-click credit pack cards (e.g., `+500 Credits`, `+2,000 Credits`, `+10,000 Credits`) to replenish the `Credit Wallet`.
   - **Immutable Usage Ledger Table**: Timestamp, Operator, Product `#ID`, Action (`Scene Generation x4 - GPT Image 1.5`, `Vision Copywriting`), Credits Deducted.

---

## Implementation Decisions

### 1. Multi-Tenant Database Schema (Supabase Postgres + RLS)
All tables enforce Row-Level Security (`workspace_id IN (SELECT workspace_id FROM workspace_members WHERE user_id = auth.uid())`):
- **`workspaces`**: `id`, `name`, `owner_id`, `copywriting_mode` (`'cli_queue' | 'direct_api'`, default `'cli_queue'`), `created_at`.
- **`workspace_members`**: `workspace_id`, `user_id`, `role` (`'owner' | 'operator'`).
- **`credit_wallets`**: `workspace_id` (PK), `monthly_credits_remaining` (int), `monthly_credits_limit` (int), `topup_credits_balance` (int), `billing_cycle_anchor` (timestamptz), `updated_at`.
- **`credit_ledger`**: `id`, `workspace_id`, `operator_id`, `product_id`, `action_type` (`'scene_generation' | 'vision_copywriting' | 'credit_topup' | 'monthly_reset'`), `provider` (text), `credits_delta` (int), `estimated_usd_cost` (numeric), `metadata` (jsonb), `created_at`.
- **`shop_profiles`**: `id`, `workspace_id`, `shop_name`, `tagline`, `brand_profile`, `voice`, `description_structure`, `formatting_rules`, `seo_rules`, `banned_language`, `policy_footer`, `require_policy_footer`, `google_sheets_webhook_url`, `next_item_number` (int, default 1).
- **`source_products`**: `id`, `workspace_id`, `shop_profile_id`, `item_number` (int), `source_key` (text), `source_url`, `source_product_id`, `source_domain`, `title`, `supplier_price`, `quotation_price`, `specs` (jsonb), `description_text`, `reference_image_id` (uuid), `notes`, `status` (`'draft' | 'approved' | 'published' | 'archived' | 'rejected'`), `edited_photos_ready` (boolean), `last_synced_at` (timestamptz), `trashed_at` (timestamptz).
- **`product_images`**: `id`, `product_id`, `workspace_id`, `role` (`'main' | 'variation' | 'description'`), `sort_index` (int), `storage_kind` (`'remote_cdn' | 'r2'`), `remote_url` (text — used for `alicdn.com` URLs at 0 MB bucket cost), `r2_key` (text, nullable — used only for manual uploads), `variation_name` (text, nullable).
- **`scene_variants`**: `id`, `product_id`, `workspace_id`, `source_image_id` (uuid), `provider` (`'openai-gpt-image' | 'google-nanobanana'`), `model_id` (text), `preset_key` (text, nullable), `prompt` (text), `strict_product_lock` (boolean), `r2_key` (text), `public_url` (text), `width` (int), `height` (int), `format` (`'jpeg' | 'png' | 'webp'`), `scrub_audit` (jsonb — recording stripped chunk types and `clean_verified: true`), `approved` (boolean), `created_at`.
- **`listing_drafts`**: `id`, `product_id`, `workspace_id`, `job_id` (uuid), `version` (int), `parent_draft_id` (uuid, nullable), `title` (text), `description` (text), `tags` (text[]), `category` (text), `evidence` (jsonb), `inspected_images` (jsonb), `conflicts` (text[]), `omitted_fields` (text[]), `warnings` (jsonb), `validation_issues` (jsonb), `review_status` (`'needs_review' | 'approved' | 'rejected'`), `review_note` (text), `created_at`.
- **`jobs`**: `id`, `workspace_id`, `product_id`, `kind` (`'copywriting.create' | 'copywriting.tweak' | 'scene.generate'`), `status` (`'queued' | 'processing' | 'completed' | 'failed' | 'cancelled'`), `instruction` (text), `target_fields` (text[]), `parent_draft_id` (uuid, nullable), `progress_stage` (text), `progress_percent` (int), `progress_message` (text), `error` (text, nullable), `started_at`, `finished_at`, `created_at`, `updated_at`.

### 2. Hybrid Asset Storage (`Cloudflare R2` + `CDN URL Referencing`)
- **Scraped AliExpress Images (`storage_kind = 'remote_cdn'`)**: Stored as `alicdn.com` / `aliexpress-media.com` URLs in `product_images.remote_url`. Never duplicated into object storage on ingest. Fetched into memory on-demand when building the 48-tile Sharp contact sheet or passing a reference photo to the `Image Provider Adapter`.
- **Generated `Scene Variants` & Direct Uploads (`storage_kind = 'r2'`)**: Stored in **Cloudflare R2** using the S3-compatible SDK under keys `workspaces/{workspaceId}/products/{productId}/scenes/{variantId}.{ext}`, served with `$0` egress fees.

### 3. `Copywriting Engine Adapter` (`cli_queue` vs. `direct_api`)
- Shared preparation & validation pipeline:
  1. Fetches up to 48 `product_images` (`reference` image first, then `description`, `main`, `variation`) and builds the numbered 6-column `sharp` contact sheet in memory (ported from `lib/evidence-sheet.ts`).
  2. When `copywriting_mode === 'cli_queue'` (default):
     - Enqueues a `jobs` row (`status = 'queued'`).
     - Exposes authenticated CLI worker endpoints (`/api/jobs/claim-next`, `/api/jobs/[id]/context`, `/api/jobs/[id]/progress`, `/api/jobs/[id]/complete`) compatible with `pnpm jobs -- claim-next` and `pnpm jobs -- complete` so the Operator's local AI CLI processes the job at **$0 API cost**.
  3. When `copywriting_mode === 'direct_api'`:
     - Atomically checks and deducts credits from `credit_wallets` (e.g., `1 credit` per copywriting run).
     - Calls `gemini-2.5-flash` (or `gpt-4.1-mini`) with the contact sheet + 2 primary images + Shop Profile voice rules and structured JSON output schema.
  4. In both modes, completion runs `validateCopywritingDraft()` (ported from `lib/contracts.ts`) to enforce `title <= 140 chars`, `1–13 unique tags <= 20 chars`, and `BUYER_COPY_BANNED_PATTERNS`, saving a new immutable `listing_drafts` version (`v1`, `v2`, ...).

### 4. `Image Provider Adapter` & `Strict Product Lock`
- Unified TypeScript interface `ImageProviderAdapter.generateSceneVariants(input)` supporting:
  - **OpenAI Provider (`openai-gpt-image`, default)**: Calls `/v1/images/edits` with `model: "gpt-image-1.5"` (or `"gpt-image-1"`), `input_fidelity: "high"`, `size: "1024x1024"`, reference product image buffer, and optional alpha `mask`.
  - **Google NanoBanana Provider (`google-nanobanana`)**: Calls Gemini `models.generateContent` with `model: "gemini-2.5-flash-image"` (or `"gemini-3-pro-image-preview"`), inline reference product image, and scene prompt.
  - **`Strict Product Lock` Mode**: When enabled, extracts the foreground alpha mask of the reference product, generates the AI background scene with natural contact shadows, and composites the original untouched product cutout onto the scene via `sharp.composite()`.
  - Atomically deducts credits from `credit_wallets` (e.g., `4 credits` per generated `Scene Variant`) and logs the exact action and estimated USD cost in `credit_ledger`.

### 5. Deterministic `Sanitized Asset` Metadata Scrubber (`sharp`)
- Every generated `Scene Variant` buffer (and any file uploaded to the standalone Quick Metadata Cleaner) runs through `sanitizeImageBuffer(inputBuffer, format)`:
  1. Inspects incoming container chunks/segments to record a `before_audit` summary (detecting `EXIF`, `XMP`, `IPTC`, PNG `caBX`/`tEXt`/`iTXt`/`eXIf`, and JPEG/WebP `APP11` `C2PA/JUMBF` markers).
  2. Decodes the image to raw uncompressed sRGB pixel bytes:
     `const { data, info } = await sharp(inputBuffer).rotate().toColorspace('srgb').raw().toBuffer({ resolveWithObject: true })`
  3. Re-encodes a brand-new container from the raw pixel bytes (`sharp(data, { raw: info }).jpeg({ quality: 95, mozjpeg: true })` or `.png()` / `.webp()`) **without** `.withMetadata()`.
  4. Inspects the output buffer to assert `exif === undefined`, `xmp === undefined`, `iptc === undefined`, and zero `caBX`/`APP11`/`JUMBF` signatures (`after_audit.clean_verified = true`) before uploading to Cloudflare R2.

### 6. Upgraded Manifest V3 Chrome Extension
- **Auto-Auth Sync**: Injects `studio-bridge.js` on the Studio web app origin to sync the active session token, `workspace_id`, and `shop_profile_id` into `chrome.storage.local` automatically.
- **In-Page 1-Click Floating Pill**: Mounts a Shadow-DOM isolated widget on AliExpress product pages (`*://*.aliexpress.com/item/*`, `*://*.aliexpress.us/item/*`) displaying live `Main / Var / Desc` image counts and a 1-click **"⚡ Send to Studio"** button.
- **`Bulk Harvest Queue` in `background.js`**: Persists a URL queue in `chrome.storage.local`, opens each AliExpress URL sequentially in an unfocused tab (`chrome.tabs.create({ url, active: false })`), triggers `content.js` programmatic scroll to fire AliExpress's lazy `desc.htm` / `fourier` XHRs (captured by `chrome.webRequest.onCompleted`), posts the harvested payload to `POST /api/products/ingest`, closes the tab, and advances to the next URL.

---

## Testing Decisions

### High-Level Testing Seams
Following `/codebase-design` and `/tdd`, we test external behavior at **three clean module seams** (never testing internal private helpers or mocking database internals unnecessarily):

1. **Seam 1 — Copywriting & Evidence Pipeline Seam (`CopywritingService` + `validateCopywritingDraft`)**:
   - **What a good test looks like**: Given a `Source Product` payload (with missing/noisy supplier description and sample image buffers) and a `Shop Profile`, verify that `prepareEvidenceSheet()` produces a valid numbered `sharp` contact sheet buffer, `validateCopywritingDraft()` blocks titles `> 140` chars, tags `> 13` or `> 20` chars, duplicate tags, and banned supplier attribution phrases, and that both `cli_queue` (`claim-next` → `complete`) and `direct_api` modes persist versioned `Listing Drafts` (`v1`, `v2` targeted field tweaks).
2. **Seam 2 — Image2Image, Credit Wallet & Metadata Scrubber Seam (`SceneGenerationService` + `sanitizeImageBuffer`)**:
   - **What a good test looks like**:
     - Inject synthetic PNG/JPEG buffers containing real `EXIF`, `XMP` (`trainedAlgorithmicMedia`), `tEXt`/`iTXt`, and `C2PA/JUMBF` (`caBX` / `APP11` `0xFFEB`) chunks into `sanitizeImageBuffer()`, and assert that the output `Sanitized Asset` buffer has valid pixel dimensions, `0` metadata chunks, and `clean_verified === true`.
     - Verify that `SceneGenerationService` passes `input_fidelity: "high"` to the OpenAI adapter, supports `Strict Product Lock` `sharp.composite()`, deducts the exact credit amount from `CreditWalletService` (blocking generation when `monthly_credits_remaining + topup_credits_balance < cost`), and increments balance on credit top-up.
3. **Seam 3 — Multi-Tenant Ingestion & Export API Seam (`IngestService` + `GoogleSheetsSyncService`)**:
   - **What a good test looks like**: Given single or bulk-harvested AliExpress payloads and direct uploads, verify tenant isolation across Workspaces, verify that `alicdn.com` images are stored as `remote_cdn` URL rows without uploading to R2, verify auto-incrementing `#ItemNumber` per `Shop Profile`, and verify the 13-column Google Sheets webhook payload format.

### Prior Art
- Port and adapt the existing Node test suite patterns from `EtsyListingStudioCodex/tests/` (`contracts.test.ts`, `product-lifecycle-and-export.test.ts`, `google-sheets-sync.test.ts`, `progress-lifecycle.test.ts`).

---

## Out of Scope

- **Bring-Your-Own-Key (BYOK) Per-User API Keys**: v1 uses central platform API keys gated by the per-Workspace `Credit Wallet`.
- **Paid Residential Proxy Server-Side Scraping**: Scraping runs at $0 cost via the Chrome Extension (`Bulk Harvest Queue` + 1-click pill) and direct photo dropzone.
- **Direct Etsy Open API Publishing**: v1 exports via the 13-column Google Sheets sync and downloadable `Sanitized Assets` ZIP bundles.

---

## Further Notes

### Investor Unit Economics Reference Summary
| Metric | MVP / Pilot (`cli_queue` + Free Tiers) | Production Scale (1,000 Products/mo) | High Scale (10,000 Products/mo) |
| :--- | :--- | :--- | :--- |
| **Supabase (Auth + Postgres DB)** | **$0 / mo** (Free Tier, `<50 MB` DB used) | **$0 / mo** (or $25/mo Pro) | **$25 / mo** (Pro Tier) |
| **Cloudflare R2 (Image Storage + Egress)** | **$0 / mo** (`10 GB` Free, `$0` Egress) | **$0 / mo** (`~1.4 GB` used, `$0` Egress) | **$0.06 / mo** (`~14 GB` used, `$0` Egress) |
| **Vision Copywriting Cost** | **$0.00 / product** (`cli_queue` mode) | **$0.004 / product** (`direct_api` mode) | **$0.004 / product** (`direct_api` mode) |
| **Image2Image (4 `Scene Variants`/product)** | **$0.156 – $0.164 / product** | **$156 – $164 / mo** | **$1,560 – $1,640 / mo** |
| **Total Monthly Spend** | **~$16 / mo** (for 100 products) | **$160 – $195 / mo** | **$1,625 – $1,705 / mo** |
