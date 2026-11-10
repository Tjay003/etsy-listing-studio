# 08: Supplier Product Ingestion — Web Dropzone, Zero-Copy CDN Catalog & Upgraded MV3 Chrome Extension

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** End-to-end **`Source Product`** ingestion and catalog management across three entry points: (1) direct raw product photo drag-and-drop in the Web App (uploading directly to Cloudflare R2), (2) a Shadow-DOM **In-Page 1-Click Floating Pill** on AliExpress product pages, and (3) a hands-free **`Bulk Harvest Queue`** in the Manifest V3 Chrome Extension (where pasting a list of AliExpress URLs sequentially opens background tabs, auto-scrolls to capture lazy-loaded `desc.htm` / `fourier` description images, and posts to the cloud Workspace), storing scraped `alicdn.com` images as zero-copy CDN URL references in Postgres (`0 MB` bucket usage) with automatic `#ItemNumber` sequencing per `Shop Profile`.

**Blocked by:** [06: Multi-Tenant Foundation — Supabase Auth, Workspaces, Shop Profiles & Credit Wallet](./06-multi-tenant-auth-workspaces-and-credit-wallet.md)

**Status:** resolved

- [x] Scraping or posting an AliExpress product creates a `Source Product` in the active `Workspace` and `Shop Profile` with an auto-incremented `#ItemNumber` (`#001`, `#002`) and stores `main`, `variation`, and `description` `alicdn.com` image URLs as `remote_cdn` rows in Postgres without duplicating bytes into R2.
- [x] Dragging and dropping raw supplier photos into the Web App's **New Product Dropzone** uploads the images to Cloudflare R2 (`storage_kind = 'r2'`) and creates a `Source Product` ready for vision copywriting and scene generation.
- [x] The upgraded Manifest V3 Chrome Extension automatically syncs the Operator's active session, `Workspace`, and `Shop Profile` from the web app without manual token or server URL copy-pasting.
- [x] Navigating to an AliExpress item page mounts a Shadow-DOM isolated floating pill showing live `Main / Var / Desc` image counts and a 1-click **"⚡ Send to Studio"** button.
- [x] Pasting a list of multiple AliExpress URLs into the **Bulk Harvest Queue** runs a resilient state machine in `background.js` (`chrome.storage.local`) that opens each URL in an unfocused background tab, triggers programmatic scroll in `content.js` to capture `desc.htm` / `fourier` description images, ingests the product to the cloud API, closes the tab, and advances through the queue.
- [x] The **Catalog & Ingest View** displays all ingested `Source Products` with search/status filtering, image count badges, reference image selection, soft-delete to trash, and item number ordering.

## Answer

Implemented on branch `subagent-Ticket-08-Implementer-self-6d26fafc`:

1. **Storage Interface & Cloudflare R2 (`src/services/storage-service.ts`)**:
   - `StorageService` interface with `upload()`, `download()`, `delete()`, `getPublicUrl()`.
   - `S3StorageService` implements Cloudflare R2 integration using `@aws-sdk/client-s3`.
   - `MemoryStorageService` provides in-memory fake storage for test suites without requiring cloud credentials or network access.
   - `fetchImageBuffer` (`src/lib/image-fetch.ts`) handles fetching remote CDN images from AliExpress or downloading R2 objects into memory buffers.

2. **Ingestion & Catalog Domain Service (`src/services/ingest-service.ts`)**:
   - `ingestAliExpressProduct`: Atomically increments `next_item_number` via Supabase RPC, generates sequential `#ItemNumber` (`#001`, `#042`), inserts `source_products`, and maps `main`, `variation`, and `description` `alicdn.com` URLs to `product_images` with `storage_kind = 'remote_cdn'` (0 bytes object storage quota used). Sets initial `reference_image_id`.
   - `ingestManualProduct`: Uploads raw supplier photos to Cloudflare R2 (`storage_kind = 'r2'`), registers them under `workspaces/{ws}/products/{id}/raw/*`, and creates `source_products` ready for scene generation and copywriting.
   - `listSourceProducts`: Queries products for active workspace and shop profile with image count aggregation, thumbnail resolution, and full support for status and text search filtering.
   - `softDeleteProduct`, `updateProduct`, `setReferenceImage`: Manages quotation price, reference photo, and soft delete lifecycle.

3. **API Routes (`src/app/api/`)**:
   - `POST /api/workspaces/[id]/products/ingest`: Ingest endpoint accepting AliExpress scraped payload, authenticating via session cookie or extension Bearer JWT.
   - `POST /api/workspaces/[id]/products/upload`: Multipart upload endpoint for raw photos.
   - `GET /api/workspaces/[id]/products`: Product catalog listing endpoint.
   - `PATCH /api/workspaces/[id]/products/[productId]`: Quotation price, reference photo, and trash state update endpoint.
   - `GET /api/extension/session`: Auto-auth discovery bridge endpoint returning active session token, workspace, and shop profile to the Chrome extension.

4. **Web UI (`/catalog` & `/harvest`)**:
   - Built with Minimalist Neobrutalism design tokens from design handoff screens 03/04 & 05 (`Space Grotesk`, `Plus Jakarta Sans`, `JetBrains Mono`, 2px ink borders, hard offset shadows, zero blur).
   - `/catalog`: Interactive pipeline bar, status filters (`All`, `Draft`, `Approved`, `Published`, `Trash`), live search, bulk harvest progress card, product table with image count badges (`M/V/D`), inline quotation price editing, and soft delete/restore.
   - `/harvest`: URL paste box with live link counter, auto-queue checkboxes, live queue progress view, and raw supplier photo dropzone (supporting drag-and-drop up to 48 images, working title, copywriter notes, and reference photo selection).

5. **Upgraded Manifest V3 Chrome Extension (`extension/`)**:
   - `manifest.json`: Manifest V3 with permissions `["activeTab", "storage", "scripting", "webRequest", "tabs", "alarms"]`.
   - `studio-bridge.js`: Injected on Studio web origins to automatically sync active session tokens and shop profiles without manual token copy-pasting.
   - `background.js`: Preserves XHR description interception (`desc.htm`, `fourier.aliexpress.com`, `descriptionModule`) in `chrome.storage.session`, and powers the persistent `Bulk Harvest Queue` state machine in `chrome.storage.local`.
   - `content.js`: Mounts a Shadow-DOM isolated in-page floating pill on AliExpress item pages (Screen 16) displaying live `Main / Var / Desc` counts, active shop profile, and 1-click "⚡ Send to Studio".
   - `popup.html`, `popup.js`, `popup.css`: Extension popup matching Screens 17 & 18 ("This tab" and "Bulk queue" views with live telemetry, pause/resume, and retry).
