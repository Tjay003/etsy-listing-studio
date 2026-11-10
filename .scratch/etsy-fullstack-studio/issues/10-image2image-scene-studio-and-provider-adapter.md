# 10: Image2Image Scene Studio (`gpt-image-1.5` High-Fidelity, NanoBanana & `Strict Product Lock`)

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** The **Image2Image Scene Studio** (Left Pane of the Split-Pane Workbench) and dual-provider **`Image Provider Adapter`** enabling an Operator to select a reference photo from a **`Source Product`**, choose between **OpenAI `gpt-image-1.5` (`input_fidelity: "high"`, default)** and **Google NanoBanana (`gemini-2.5-flash-image`)**, optionally enable **`Strict Product Lock`** (`sharp.composite()` 1:1 original product pixel overlay), pick from 4 **`Scene Presets`** (*Studio Marble/Wood Hero*, *Hand-Held Lifestyle*, *Aesthetic Desk Flat-Lay*, *Warm Daily Context*) or a custom prompt, atomically deduct credits from the **`Credit Wallet`**, automatically scrub 100% of AI metadata via `sanitizeImageBuffer` before saving to **Cloudflare R2**, and display **`🛡️ Clean: 0 EXIF / 0 C2PA`** badges on every generated **`Scene Variant`**.

**Blocked by:** [07: Sanitized Asset Metadata Scrubber (`sharp` 0-EXIF / 0-C2PA) & Standalone Cleaner UI](./07-sanitized-asset-metadata-scrubber-and-cleaner-ui.md), [08: Supplier Product Ingestion — Web Dropzone, Zero-Copy CDN Catalog & Upgraded MV3 Chrome Extension](./08-supplier-product-ingestion-and-bulk-chrome-extension.md)

**Status:** resolved

- [x] The `Image Provider Adapter` supports both `openai-gpt-image` (`/v1/images/edits` with `model: "gpt-image-1.5"`, `input_fidelity: "high"`, and `1024x1024` output) as the default provider and `google-nanobanana` (`gemini-2.5-flash-image`) behind a unified scene-generation contract.
- [x] Enabling the **`Strict Product Lock`** toggle extracts the foreground product cutout, generates the AI background scene with natural contact shadows, and composites the untouched original product pixels on top via `sharp.composite()`.
- [x] Before calling the image provider, the service atomically checks and deducts the required credits from the Workspace's `Credit Wallet` and records the provider, model, and estimated USD cost in `credit_ledger`.
- [x] Every generated image buffer is passed through `sanitizeImageBuffer()` **before** being uploaded to Cloudflare R2 (`storage_kind = 'r2'`), guaranteeing zero `EXIF`, `XMP`, `IPTC`, or `C2PA/JUMBF` metadata ever reaches storage.
- [x] In the **Split-Pane Studio UI (Left Pane)**, Operators can select a reference image, toggle providers and `Strict Product Lock`, trigger 1–4 `Scene Presets` or custom prompts, view the `🛡️ Clean: 0 EXIF / 0 C2PA` forensics badge on each card, and approve/reject `Scene Variants` for the product gallery.

## Answer

### What Was Built
1. **Unified `ImageProviderAdapter` & Multi-Provider Engine (`src/services/image-provider-adapter.ts`)**:
   - `OpenAiImageProvider`: Calls OpenAI `POST /v1/images/edits` with `model: "gpt-image-1.5"`, `input_fidelity: "high"`, `size: "1024x1024"`, and `response_format: "b64_json"`.
   - `GoogleNanoBananaProvider`: Calls Gemini `POST .../models/gemini-2.5-flash-image:generateContent` with reference image `inlineData` and `responseModalities: ["IMAGE"]`.
   - `FakeImageProvider`: Deterministic offline fixture generating 1024x1024 SVG/PNG composite buffers for testing without external API credentials.
   - Provider factory (`getImageProvider`, `setImageProviderForTesting`) with automatic test-environment fallback.
   - Built-in 4 default Scene Presets: `marble_wood_hero`, `hand_held_lifestyle`, `desk_flat_lay`, and `warm_daily_context`.

2. **Strict Product Lock Cutout & Compositor (`src/services/image-provider-adapter.ts`)**:
   - `extractProductCutout()`: Analyzes input buffer, extracts alpha channel or computes Euclidean background color delta from corner pixels to construct an alpha mask and RGBA cutout.
   - `applyStrictProductLock()`: Resizes and centers the original 1:1 product cutout onto the generated background scene and blends via `sharp.composite([{ input: scaledCutout, blend: "over" }])`, preserving 100% bit-exact original product pixels.

3. **`SceneGenerationService` Orchestration & Persistence (`src/services/scene-generation-service.ts`)**:
   - Atomically deducts 4 credits per generated scene (e.g. 16 credits for 4 scenes) via `deductCredits()` in `credit_wallets` + records action and estimated USD cost ($0.041 for OpenAI, $0.039 for NanoBanana) in `credit_ledger`.
   - Throws `InsufficientCreditsError` and blocks generation without side effects if balance is insufficient.
   - Resolves reference image from `product_images` (whether `remote_cdn` or `r2`) via `fetchImageBuffer()`.
   - Mandatory metadata scrubber pass: Passes all generated buffers through `sanitizeImageBuffer()` prior to object upload, verifying `clean_verified: true` and 0 EXIF / 0 C2PA.
   - Uploads sanitized image buffer to Cloudflare R2 under key `workspaces/{workspaceId}/products/{productId}/scenes/{variantId}.jpg`.
   - Persists records to `scene_variants` table and manages variant approvals (`setVariantApproval`), syncing `source_products.edited_photos_ready`.
   - Deletion support (`deleteSceneVariant`): Cleans up R2 storage and database row.

4. **REST API Endpoints**:
   - `POST /api/workspaces/[workspaceId]/products/[productId]/scenes`: Generates 1–4 variants for a product with credit deduction.
   - `GET /api/workspaces/[workspaceId]/products/[productId]/scenes`: Lists variants for a product.
   - `PATCH /api/workspaces/[workspaceId]/products/[productId]/scenes/[variantId]`: Approves/unapproves a variant and syncs `edited_photos_ready`.
   - `DELETE /api/workspaces/[workspaceId]/products/[productId]/scenes/[variantId]`: Discards a variant and removes object from R2.

5. **Studio Left Pane Component & Workbench Page (`src/components/studio/scene-studio-pane.tsx`, `src/app/(app)/studio/page.tsx`)**:
   - Reference photo selector with thumbnail strip, role tags (`MAIN`, `VAR`, `DESC`), and active selection indicator.
   - Provider toggle (`GPT Image 1.5 [HIGH FIDELITY]` vs `NanoBanana 2.5`).
   - Strict 1:1 Product Lock switch.
   - 4 Scene Preset selection cards + custom prompt input box.
   - Generation controls with credit badge (`−4 cr` / `−16 cr`) and loading spinner.
   - Scene variants cards displaying `🛡️ Clean: 0 EXIF / 0 C2PA` badge (which opens `ForensicsAuditModal` with full container metadata inspection), approval toggle (`Approve` / `In gallery`), side-by-side comparison modal with original reference photo, direct download, and delete.
   - Enabled `/studio` link in primary navigation (`ready: true`).

### Verification & Testing
- Unit & integration tests written with TDD:
  - `tests/unit/image-provider-adapter.test.ts`: Verifies OpenAI `gpt-image-1.5` high fidelity requests, Google NanoBanana `gemini-2.5-flash-image` multimodal payload, `FakeImageProvider` determinism, and `applyStrictProductLock` pixel compositing.
  - `tests/integration/scene-generation-service.test.ts`: Verifies atomic credit deduction (4 cr/scene), `InsufficientCreditsError` blocking, metadata scrubbing before R2 upload, and variant approval / deletion lifecycles.
  - `tests/integration/scene-api-routes.test.ts`: Verifies `POST`, `GET`, `PATCH`, and `DELETE` endpoints with bearer authentication.
- Full suite pass: 15 test files, 60 tests passing (`corepack pnpm test`).
- Typecheck & Lint: `corepack pnpm typecheck` (0 errors) and `corepack pnpm lint` (0 warnings).
- Production build: `corepack pnpm build` compiled all routes successfully.
