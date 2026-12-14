# Etsy Listing Studio

A multi-tenant full-stack product listing workbench that transforms supplier products into Etsy-ready listings through vision-led copywriting, product-preserving image generation, and metadata sanitization.

## Language

### Tenancy & Operations

**Operator**:
An authenticated user who imports supplier products, generates copy and product scenes, and manages listings within a Workspace.
_Avoid_: Customer, buyer, client, end-user

**Platform Admin**:
A privileged system administrator who oversees all Workspaces, monitors aggregate cloud API spend, and issues Credit Grants or adjustments.
_Avoid_: Superuser, owner, moderator, staff

**Workspace**:
An isolated tenant environment belonging to an Operator (or team), holding their Shop Profiles, Source Products, Scene Variants, and Listing Drafts.
_Avoid_: Environment, folder, account, directory

**Shop Profile**:
A configuration within a Workspace representing a specific Etsy storefront, including brand voice rules, banned phrases, and its target Google Sheets sync tab.
_Avoid_: Store, tenant, channel

**Credit Wallet**:
The per-Workspace balance of usage-based credits consumed by cloud AI actions, backed by an immutable ledger of every grant, adjustment, and generation charge.
_Avoid_: Token bucket, billing account, quota, trial counter

**Credit Grant**:
A manual, non-expiring credit addition or adjustment issued by a Platform Admin to a Workspace's Credit Wallet with a recorded reason.
_Avoid_: Top-up, voucher, bonus, allowance

**Storage Quota**:
The most bytes of stored images (Source Product images and Scene Variants) one Workspace may hold, 2 GB by default. Uploads past it are refused with a "Storage full" message.
_Avoid_: Credit, allowance, disk limit, bucket limit

**Trash**:
The holding area for Source Products an Operator has deleted from a Shop Profile. Items can be restored, and are deleted permanently, images included, after 30 days.
_Avoid_: Archive, recycle bin, deleted items

### Product & Copywriting Pipeline

**Copywriting Engine Adapter**:
A switchable execution interface supporting both local CLI agent job claiming (`cli_queue` mode at $0 extra API cost) and in-process cloud LLM execution (`direct_api` mode for production).
_Avoid_: Worker toggle, LLM wrapper

**Bulk Harvest Queue**:
An ordered list of supplier product URLs processed sequentially in background tabs by the Chrome Extension to ingest multiple Source Products without manual tab-by-tab interaction.
_Avoid_: Batch scraper, crawler, bot queue

**Source Product**:
The immutable raw product record ingested from a supplier (via the Chrome Extension or direct image upload), comprising supplier images (`main`, `variation`, `description`) and raw supplier specs.
_Avoid_: Raw item, scraped folder, product draft

**Evidence Ledger**:
The structured collection of verified product facts derived from supplier specifications, printed text in images, and direct visual observation, used to ground copywriting without fluff or hallucination.
_Avoid_: Prompt context, scratch notes

**Listing Draft**:
An immutable, versioned output containing an Etsy-compliant SEO title (max 140 chars), buyer-facing description, 13 SEO tags (max 20 chars each), and taxonomy category.
_Avoid_: Generated text, copy output

### Image & Asset Pipeline

**Image Provider Adapter**:
A unified plugin interface wrapping external image-to-image engines (OpenAI GPT Image, Google NanoBanana) behind a consistent scene-generation contract.
_Avoid_: Model wrapper, AI client

**Scene Variant**:
An AI-generated lifestyle or studio image created via image-to-image transformation that places the exact physical product from a Source Product into a new background or mockup scene.
_Avoid_: AI photo, fake image, render

**Scene Preset**:
A reusable prompt and lighting template (such as Studio Hero, Hand-Held Lifestyle, Desk Flat-Lay, or Warm Daily Context) applied to generate consistent Scene Variants without manual prompt writing.
_Avoid_: Prompt snippet, style filter

**Gallery Order**:
The Operator-chosen order of a product's approved Scene Variants: by `position` (nulls last), then created time, then id. Studio, export, Drive and Sheets all use it.
_Avoid_: Photo sort, scene order

**Main Photo**:
Photo #1 in the Gallery Order, which Etsy uses as the listing's search thumbnail.
_Avoid_: Hero image, cover photo

**Alt Text**:
Per-photo descriptive text for Etsy, max 250 characters; template default, Operator-editable, blank lets Etsy generate it.
_Avoid_: Caption, image description

**Strict Product Lock**:
A hybrid generation mode that extracts the exact alpha cutout of a Source Product and composites its untouched original pixels via `sharp.composite()` over an AI-generated background scene to guarantee zero geometric drift.
_Avoid_: Overlay mode, cutout paste

**Sanitized Asset**:
An exported image file stripped of all EXIF, XMP, IPTC, C2PA/JUMBF provenance manifests, and generator text chunks via clean pixel re-encoding.
_Avoid_: Cleaned photo, scrubbed file

**Listing Export**:
The browser-built ZIP of `listing.xlsx` plus Sanitized Asset photos in Gallery Order; replaces the server listing pack.
_Avoid_: Listing pack, export bundle
