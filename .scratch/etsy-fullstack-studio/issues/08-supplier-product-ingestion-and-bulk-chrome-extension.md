# 08: Supplier Product Ingestion — Web Dropzone, Zero-Copy CDN Catalog & Upgraded MV3 Chrome Extension

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** End-to-end **`Source Product`** ingestion and catalog management across three entry points: (1) direct raw product photo drag-and-drop in the Web App (uploading directly to Cloudflare R2), (2) a Shadow-DOM **In-Page 1-Click Floating Pill** on AliExpress product pages, and (3) a hands-free **`Bulk Harvest Queue`** in the Manifest V3 Chrome Extension (where pasting a list of AliExpress URLs sequentially opens background tabs, auto-scrolls to capture lazy-loaded `desc.htm` / `fourier` description images, and posts to the cloud Workspace), storing scraped `alicdn.com` images as zero-copy CDN URL references in Postgres (`0 MB` bucket usage) with automatic `#ItemNumber` sequencing per `Shop Profile`.

**Blocked by:** [06: Multi-Tenant Foundation — Supabase Auth, Workspaces, Shop Profiles & Credit Wallet](./06-multi-tenant-auth-workspaces-and-credit-wallet.md)

**Status:** ready-for-agent

- [ ] Scraping or posting an AliExpress product creates a `Source Product` in the active `Workspace` and `Shop Profile` with an auto-incremented `#ItemNumber` (`#001`, `#002`) and stores `main`, `variation`, and `description` `alicdn.com` image URLs as `remote_cdn` rows in Postgres without duplicating bytes into R2.
- [ ] Dragging and dropping raw supplier photos into the Web App's **New Product Dropzone** uploads the images to Cloudflare R2 (`storage_kind = 'r2'`) and creates a `Source Product` ready for vision copywriting and scene generation.
- [ ] The upgraded Manifest V3 Chrome Extension automatically syncs the Operator's active session, `Workspace`, and `Shop Profile` from the web app without manual token or server URL copy-pasting.
- [ ] Navigating to an AliExpress item page mounts a Shadow-DOM isolated floating pill showing live `Main / Var / Desc` image counts and a 1-click **"⚡ Send to Studio"** button.
- [ ] Pasting a list of multiple AliExpress URLs into the **Bulk Harvest Queue** runs a resilient state machine in `background.js` (`chrome.storage.local`) that opens each URL in an unfocused background tab, triggers programmatic scroll in `content.js` to capture `desc.htm` / `fourier` description images, ingests the product to the cloud API, closes the tab, and advances through the queue.
- [ ] The **Catalog & Ingest View** displays all ingested `Source Products` with search/status filtering, image count badges, reference image selection, soft-delete to trash, and item number ordering.
