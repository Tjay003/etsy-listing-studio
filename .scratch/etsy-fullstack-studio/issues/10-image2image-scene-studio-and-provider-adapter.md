# 10: Image2Image Scene Studio (`gpt-image-1.5` High-Fidelity, NanoBanana & `Strict Product Lock`)

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** The **Image2Image Scene Studio** (Left Pane of the Split-Pane Workbench) and dual-provider **`Image Provider Adapter`** enabling an Operator to select a reference photo from a **`Source Product`**, choose between **OpenAI `gpt-image-1.5` (`input_fidelity: "high"`, default)** and **Google NanoBanana (`gemini-2.5-flash-image`)**, optionally enable **`Strict Product Lock`** (`sharp.composite()` 1:1 original product pixel overlay), pick from 4 **`Scene Presets`** (*Studio Marble/Wood Hero*, *Hand-Held Lifestyle*, *Aesthetic Desk Flat-Lay*, *Warm Daily Context*) or a custom prompt, atomically deduct credits from the **`Credit Wallet`**, automatically scrub 100% of AI metadata via `sanitizeImageBuffer` before saving to **Cloudflare R2**, and display **`🛡️ Clean: 0 EXIF / 0 C2PA`** badges on every generated **`Scene Variant`**.

**Blocked by:** [07: Sanitized Asset Metadata Scrubber (`sharp` 0-EXIF / 0-C2PA) & Standalone Cleaner UI](./07-sanitized-asset-metadata-scrubber-and-cleaner-ui.md), [08: Supplier Product Ingestion — Web Dropzone, Zero-Copy CDN Catalog & Upgraded MV3 Chrome Extension](./08-supplier-product-ingestion-and-bulk-chrome-extension.md)

**Status:** ready-for-agent

- [ ] The `Image Provider Adapter` supports both `openai-gpt-image` (`/v1/images/edits` with `model: "gpt-image-1.5"`, `input_fidelity: "high"`, and `1024x1024` output) as the default provider and `google-nanobanana` (`gemini-2.5-flash-image`) behind a unified scene-generation contract.
- [ ] Enabling the **`Strict Product Lock`** toggle extracts the foreground product cutout, generates the AI background scene with natural contact shadows, and composites the untouched original product pixels on top via `sharp.composite()`.
- [ ] Before calling the image provider, the service atomically checks and deducts the required credits from the Workspace's `Credit Wallet` and records the provider, model, and estimated USD cost in `credit_ledger`.
- [ ] Every generated image buffer is passed through `sanitizeImageBuffer()` **before** being uploaded to Cloudflare R2 (`storage_kind = 'r2'`), guaranteeing zero `EXIF`, `XMP`, `IPTC`, or `C2PA/JUMBF` metadata ever reaches storage.
- [ ] In the **Split-Pane Studio UI (Left Pane)**, Operators can select a reference image, toggle providers and `Strict Product Lock`, trigger 1–4 `Scene Presets` or custom prompts, view the `🛡️ Clean: 0 EXIF / 0 C2PA` forensics badge on each card, and approve/reject `Scene Variants` for the product gallery.
