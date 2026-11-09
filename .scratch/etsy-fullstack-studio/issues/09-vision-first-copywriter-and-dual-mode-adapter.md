# 09: Vision-First Zero-Fluff Copywriter & Dual-Mode Copywriting Engine Adapter (`cli_queue` + `direct_api`)

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** The evidence-led vision copywriting pipeline and Studio UI that generates Etsy-compliant **`Listing Drafts`** (`Title <= 140 chars`, `Description`, `13 Unique Tags <= 20 chars`, `Category`) and a structured **`Evidence Ledger`** directly from product photos (even when supplier descriptions are empty or noisy)—compositing up to 48 product images into a numbered 6-column `sharp` contact sheet, enforcing zero-fluff validation (`validateCopywritingDraft`), supporting immutable versioned drafts (`v1`, `v2`) and targeted single-field tweaks, and running via the **`Copywriting Engine Adapter`** (`cli_queue` mode by default so `pnpm jobs -- claim-next` / `complete` runs at **$0 API cost**, with a 1-switch `direct_api` mode for in-process cloud LLM execution).

**Blocked by:** [08: Supplier Product Ingestion — Web Dropzone, Zero-Copy CDN Catalog & Upgraded MV3 Chrome Extension](./08-supplier-product-ingestion-and-bulk-chrome-extension.md)

**Status:** ready-for-agent

- [ ] `prepareEvidenceSheet` fetches up to 48 `Source Product` images (`reference` image first, then `description`, `main`, `variation` from `remote_cdn` URLs or R2) and composites a numbered 6-column `sharp` contact sheet buffer with its 1-based image index manifest.
- [ ] In `cli_queue` mode (default), queueing single or batch copywriting in the web UI creates `queued` jobs that a local CLI agent can list, claim (`pnpm jobs -- claim-next`), fetch context/contact-sheet for (`pnpm jobs -- context <id>`), report progress on, and complete (`pnpm jobs -- complete <id> <draft.json>`) at $0 extra API cost.
- [ ] In `direct_api` mode (`COPYWRITING_MODE="direct_api"`), queueing copywriting executes the vision prompt in-process against the configured multimodal LLM (`gemini-2.5-flash` / `gpt-4.1-mini`), deducts credits from the Workspace `Credit Wallet`, and saves the completed `Listing Draft`.
- [ ] Every completed draft is validated by `validateCopywritingDraft()`, enforcing `title <= 140 chars`, `1–13 unique case-insensitive tags <= 20 chars`, non-empty `category`, `price === null`, and blocking banned supplier-attribution or negative-spec phrases (`BUYER_COPY_BANNED_PATTERNS`).
- [ ] In the **Split-Pane Listing Studio UI (Right Pane)**, the Operator can inspect the generated `Title`, `Description`, `13 Tags`, `Category`, and collapsible `Evidence Ledger`, switch between immutable versions (`v1`, `v2`), and trigger **Targeted Field Tweaks** (regenerating only selected fields while preserving unchanged fields and the existing `Evidence Ledger`).
