# Wayfinder Map: Etsy Full-Stack Listing Studio

Label: `wayfinder:map`

## Destination

Produce (1) an **Investor Budget & Unit Economics Report** (initial setup cost, monthly hosting baseline, and per-listing AI costs across 100 / 1,000 / 10,000 products) and (2) a **locked v1 Full-Stack Specification** for the multi-tenant Etsy Listing Studio (Supabase Auth + Workspaces, Bulk Chrome Extension + Drag-and-Drop Ingestion, Vision-First Zero-Fluff Copywriter, Dual-Provider Image2Image Studio, AI Metadata Scrubber, and 13-Column Google Sheets Sync), ready to collapse via `/to-spec` and `/to-tickets`.

## Notes

- **Domain Glossary**: Always consult and maintain [`GLOSSARY.md`](../../GLOSSARY.md) and [`docs/adr/`](../../docs/adr/).
- **Skills to Consult**: Call `grilling` and `domain-modeling` on every `grilling` ticket; call `research` on `research` tickets; call `prototype` on `prototype` tickets.
- **Prior Art**: Existing local workbench lives at `C:/Users/Tyrone James Bacolod/OneDrive/Desktop/All Apps/Bacolod FIles/PROJECTS/EtsyListingStudioCodex`.
- **Core Stack Locked**: Next.js (App Router) + Supabase (Auth, Postgres RLS, Storage) per [ADR-0001](../../docs/adr/0001-supabase-for-multi-tenant-auth-db-storage.md) and Browser Extension Bulk Harvesting + Direct Upload per [ADR-0002](../../docs/adr/0002-browser-extension-harvesting-over-proxy-scrapers.md).

## Decisions so far

<!-- One line per resolved ticket: - [Ticket Title](./issues/NN-slug.md): one-line gist of the resolution -->

- [Investor Cost & Unit Economics Benchmark (Image Generation, Vision Copywriting & Cloud Hosting)](./issues/01-investor-unit-economics-and-api-pricing.md): Upfront MVP fixed infra is **$0–$5/mo** ($30–$45/mo on Production Pro); variable AI cost (1 Vision Copywriting run + 4 `1024×1024` `Scene Variants`) is **$0.160/product** on Google NanoBanana (`gemini-2.5-flash-image`) or **$0.169–$0.209/product** on OpenAI `gpt-image-1.5`/`gpt-image-1` Medium, yielding all-in monthly budgets of **$16–$26/mo (100 products)**, **$190–$254/mo (1,000 products)**, and **$1,660–$2,167/mo (10,000 products)**. See [research report](./research/01-investor-unit-economics-and-api-pricing.md).
- [Image2Image Product Preservation & AI Metadata/C2PA Sanitization Forensics](./issues/02-image2image-product-preservation-and-metadata-forensics.md): Use a dual-mode `Image Provider Adapter` (`gpt-image-1`/`1.5` with explicit `input_fidelity="high"` + alpha `mask`, or NanoBanana `gemini-2.5-flash-image` / `gemini-3-pro-image-preview`, plus an optional `sharp.composite()` Strict Product Lock overlay for 100% bit-exact product geometry) paired with a two-step `sharp` `.raw().toBuffer()` re-encoding scrubber that strips 100% of EXIF, XMP, IPTC (`trainedAlgorithmicMedia`), PNG `caBX`/`tEXt`/`iTXt`/`zTXt`/`eXIf`, and JPEG/WebP `APP11`/`C2PA` JUMBF manifests (and note that OpenAI embeds only C2PA container metadata, whereas Google also embeds pixel-level SynthID). See [research report](./research/02-image2image-product-preservation-and-metadata-forensics.md).
- [EtsyListingStudioCodex Reusability & Bulk Extension Architecture Audit](./issues/03-codex-studio-porting-and-extension-audit.md): Port ~95% of pure domain logic (`contracts.ts` validation & banned-phrase rules, `evidence-sheet.ts` 48-tile Sharp contact sheet compositor, and `google-apps-script-template.ts` 13-column multi-shop sync) directly; map local filesystem stores to Supabase Postgres RLS tables (`workspaces`, `shop_profiles`, `source_products`, `product_images`, `scene_variants`, `listing_drafts`, `jobs`) + Storage buckets; upgrade MV3 Chrome Extension with a `background.js` Bulk Harvest Queue (`chrome.storage.local` + background tabs), Shadow-DOM in-page 1-click pill, and automatic web-app auth sync. See [research report](./research/03-codex-studio-porting-and-extension-audit.md).
- [Lock Image2Image Scene Workflow, Provider Defaults & Metadata Cleaning UX](./issues/04-image2image-workflow-and-scene-templates.md): Default to OpenAI `gpt-image-1.5` (`input_fidelity: "high"`) with 1-click switch to NanoBanana (`gemini-2.5-flash-image`) plus an optional `Strict Product Lock` (`sharp.composite()`) toggle; provide 4 default `Scene Presets` (`1024×1024`) + custom prompt box; scrub 100% of EXIF/XMP/IPTC/C2PA metadata via `sharp` raw-buffer re-encoding before storage, show a "0 EXIF / 0 C2PA" badge on cards, and include a standalone Quick Metadata Cleaner dropzone.
- [Lock Supabase Multi-Tenant Schema, Bulk Extension Bridge & Vision-First Copywriter Pipeline](./issues/05-multi-tenant-schema-extension-bridge-and-vision-copywriter.md): Use Supabase (Auth + Postgres RLS) + Cloudflare R2 ($0 egress, 10 GB free) for generated/uploaded images + CDN URL referencing (`alicdn.com`) for scraped supplier photos ([ADR-0001](../../docs/adr/0001-supabase-for-multi-tenant-auth-db-storage.md)); implement a dual-mode `Copywriting Engine Adapter` (`cli_queue` mode for $0 API cost now, 1-switch `direct_api` mode for production per [ADR-0003](../../docs/adr/0003-dual-mode-copywriting-adapter-cli-and-api.md)); use central platform API keys with a per-Workspace `Credit Wallet` (monthly allowance + top-up credits + usage dashboard, no BYOK).
- [13-Column Google Sheets Multi-Shop Sync & Sanitized Listing Pack ZIP Export](./issues/11-google-sheets-multi-shop-sync-and-zip-export.md): Complete review, approval, and export workflow with 13-column Google Sheets sync (`ID`, `Title`, `Link`, `Edited Photo Ready?`, `Status`, `Category`, `Etsy Title`, `Description`, `Tags`, `Aliexpress Price`, `Quotation Price`, `Folder/Slug Name`, `Last Synced`), multi-shop tab routing, embedded v3 Apps Script template setup wizard, and sanitized ZIP pack export (`0 EXIF / 0 C2PA`).

## Not yet specified

*(All Wayfinder decisions resolved — ready for `/to-spec` and `/to-tickets`.)*

## Out of scope

- **Bring-Your-Own-Key (BYOK) Per-User API Keys**: Ruled out for v1 in favor of central platform API keys managed via the Workspace `Credit Wallet` (monthly allowance + credit top-ups).
- **Public SaaS Self-Serve Billing & Stripe Paywalls**: Ruled out for v1 during initial map charting; v1 targets authenticated Multi-Operator Team Workspaces with a built-in `Credit Wallet` and top-up ledger.
- **Paid Residential Proxy Server-Side AliExpress Scraping**: Ruled out per [ADR-0002](../../docs/adr/0002-browser-extension-harvesting-over-proxy-scrapers.md) in favor of the $0 Chrome Extension Bulk Harvest Queue + Direct Image Upload.
- **Direct Etsy Open API Auto-Publishing**: v1 exports via the proven 13-column Google Sheets sync and downloadable `Sanitized Assets` + copy packs rather than requiring Etsy OAuth shop app approval upfront.
