# 09: Vision-First Zero-Fluff Copywriter & Dual-Mode Copywriting Engine Adapter (`cli_queue` + `direct_api`)

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** The evidence-led vision copywriting pipeline and Studio UI that generates Etsy-compliant **`Listing Drafts`** (`Title <= 140 chars`, `Description`, `13 Unique Tags <= 20 chars`, `Category`) and a structured **`Evidence Ledger`** directly from product photos (even when supplier descriptions are empty or noisy)—compositing up to 48 product images into a numbered 6-column `sharp` contact sheet, enforcing zero-fluff validation (`validateCopywritingDraft`), supporting immutable versioned drafts (`v1`, `v2`) and targeted single-field tweaks, and running via the **`Copywriting Engine Adapter`** (`cli_queue` mode by default so `pnpm jobs -- claim-next` / `complete` runs at **$0 API cost**, with a 1-switch `direct_api` mode for in-process cloud LLM execution).

**Blocked by:** [08: Supplier Product Ingestion — Web Dropzone, Zero-Copy CDN Catalog & Upgraded MV3 Chrome Extension](./08-supplier-product-ingestion-and-bulk-chrome-extension.md)

**Status:** resolved

- [x] `prepareEvidenceSheet` fetches up to 48 `Source Product` images (`reference` image first, then `description`, `main`, `variation` from `remote_cdn` URLs or R2) and composites a numbered 6-column `sharp` contact sheet buffer with its 1-based image index manifest.
- [x] In `cli_queue` mode (default), queueing single or batch copywriting in the web UI creates `queued` jobs that a local CLI agent can list, claim (`pnpm jobs -- claim-next`), fetch context/contact-sheet for (`pnpm jobs -- context <id>`), report progress on, and complete (`pnpm jobs -- complete <id> <draft.json>`) at $0 extra API cost.
- [x] In `direct_api` mode (`COPYWRITING_MODE="direct_api"`), queueing copywriting executes the vision prompt in-process against the configured multimodal LLM (`gemini-2.5-flash` / `gpt-4.1-mini`), deducts credits from the Workspace `Credit Wallet`, and saves the completed `Listing Draft`.
- [x] Every completed draft is validated by `validateCopywritingDraft()`, enforcing `title <= 140 chars`, `1–13 unique case-insensitive tags <= 20 chars`, non-empty `category`, `price === null`, and blocking banned supplier-attribution or negative-spec phrases (`BUYER_COPY_BANNED_PATTERNS`).
- [x] In the **Split-Pane Listing Studio UI (Right Pane)**, the Operator can inspect the generated `Title`, `Description`, `13 Tags`, `Category`, and collapsible `Evidence Ledger`, switch between immutable versions (`v1`, `v2`), and trigger **Targeted Field Tweaks** (regenerating only selected fields while preserving unchanged fields and the existing `Evidence Ledger`).

## Answer

### Architectural Summary & Implemented Deliverables

1. **Pure Domain Data Contracts & Validation (`src/lib/domain/contracts.ts`)**:
   - Ported authoritative data types: `ImageRole`, `JobStatus`, `ReviewStatus`, `EvidenceKind`, `ListingEvidenceV1`, `ListingWarningV1`, `ListingValidationIssueV1`, `CopywritingResultDraftV1`, `CopywritingResultV1`, and `JOB_PROGRESS_MILESTONES`.
   - `validateCopywritingDraft(draft, options)` validates Etsy limits:
     - `title`: required, max 140 characters (`title_too_long` blocking), emits `title_wordy` warning if > 15 words.
     - `description`: customer-ready, rejects `BUYER_COPY_BANNED_PATTERNS` (`source_attribution_in_copy`, `non_selling_supplier_field_in_copy`), and enforces shop-specific custom banned language (`shop_banned_phrase_in_copy`).
     - `tags`: 1 to 13 unique tags, case-insensitive deduplication, max 20 chars per tag (`tag_too_long`, `duplicate_tag`, `too_many_tags`).
     - `category`: required defensible Etsy category.
     - `price`: strictly `null` (`price_must_be_manual`) for operator manual control.

2. **Sharp Vision Evidence Sheet Compositor (`src/services/evidence-sheet.ts`)**:
   - `prepareEvidenceSheet(options)`: sorts up to 48 images with operator-selected reference image first, followed by role priority (`description` -> `main` -> `variation`), auto-orients, resizes to 208×208 on warm `#f7f4ed` background, and composites onto a 6-column `#e8e1d6` canvas with sharp.
   - Composites 1-based visual index badges (`#1`, `#2`, `#1 REF`) on each tile for seamless LLM multimodal vision inspection, returning JPEG buffer and JSON manifest.

3. **Dual-Mode Copywriting Service (`src/services/copywriting-service.ts`)**:
   - `cli_queue` mode (default, $0 API cost): enqueues jobs in Supabase `jobs` table with stages `queued` -> `claimed` -> `context` -> `evidence` -> `synthesis` -> `validation` -> `completed`.
   - `direct_api` mode: executes vision copywriting in-process, deducts 1 credit from the workspace Credit Wallet via `deductCredits()`, generates draft, and saves versioned draft.
   - Targeted tweaks (`copywriting.tweak`): merges selected updated fields (`title`, `description`, `tags`, or `category`) while preserving unchanged fields and original `Evidence Ledger`.
   - Immutable versioned persistence into `listing_drafts` (`v1`, `v2`, etc.).

4. **CLI Worker Lifecycle (`src/cli/jobs.ts`) & Script (`"jobs": "tsx src/cli/jobs.ts"`)**:
   - Subcommands supported: `list`, `claim-next`, `context`, `prepare-evidence`, `settings`, `progress`, `check-cancel`, `complete`, `fail`, `cancelled`.

5. **REST API Endpoints**:
   - `POST /api/workspaces/[workspaceId]/jobs` (enqueue job)
   - `GET /api/workspaces/[workspaceId]/jobs` (list/filter jobs)
   - `GET /api/workspaces/[workspaceId]/jobs/[jobId]` (job status and context)
   - `POST /api/workspaces/[workspaceId]/jobs/[jobId]/progress` (progress update)
   - `POST /api/workspaces/[workspaceId]/jobs/[jobId]/complete` (complete job with draft)
   - `GET /api/workspaces/[workspaceId]/products/[productId]/drafts` (list product draft versions)
   - `POST /api/workspaces/[workspaceId]/products/[productId]/drafts/[draftId]/approve` (approve draft version)

6. **Split-Pane Studio UI & Right Pane Component (`src/components/studio/copywriter-pane.tsx` & `src/app/(app)/studio/[productId]/`)**:
   - Studio Right Pane: version switcher (`v1`, `v2`), mode badge (`CLI Queue · $0` / `Direct API · 1 cr`), validation telemetry bar, title editor with targeted tweak drawer (`Make v2`), category editor, description editor, 13 SEO tag chip manager, collapsible Evidence Ledger with category filters, quotation price input, approval button, and listing pack download.
   - Studio Left Pane: Scene Studio presets, supplier photo gallery, and 48-tile contact sheet preview.
   - Navigation links updated to enable Listing & Scene Studio.

### Verification Status
- Tests: 17 passed test files, 61 passing unit & integration tests (`pnpm test`).
- Typecheck: `tsc --noEmit` passed with 0 errors.
- Lint: `next lint` passed with 0 warnings or errors.
- Build: `next build` succeeded with 15/15 generated routes.
