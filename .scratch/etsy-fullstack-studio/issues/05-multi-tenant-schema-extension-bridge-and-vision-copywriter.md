# 05: Lock Supabase Multi-Tenant Schema, Bulk Extension Bridge & Vision-First Copywriter Pipeline

Type: `grilling`
Label: `wayfinder:grilling`
Status: `resolved`
Blocked by: 01, 03

## Question

Using the unit economics from [01: Investor Cost & Unit Economics Benchmark](./01-investor-unit-economics-and-api-pricing.md) and the codebase audit from [03: EtsyListingStudioCodex Reusability & Bulk Extension Architecture Audit](./03-codex-studio-porting-and-extension-audit.md), decide:

1. How should Workspaces, Operators, and API key management work in v1 (central investor-funded API keys with optional per-user usage tracking vs. per-Workspace BYOK API keys)?
2. How should the Vision-First Zero-Fluff Copywriter execute in the web app (synchronous 1-click server action / streaming route vs. background database job queue for bulk generation across 10+ products) when supplier text descriptions are missing or noisy?
3. What is the exact workflow for the upgraded Chrome Extension Bulk Harvest Queue + Direct Image Drag-and-Drop, and how does it connect to the 13-column Google Sheets multi-shop sync?

## Answer

1. **Hybrid Storage Architecture (`Supabase Auth/Postgres` + `Cloudflare R2` + `CDN URL Referencing`)**: Keep Supabase strictly for Auth and Postgres RLS tables; store scraped AliExpress supplier photos as `alicdn.com` URL references in Postgres (0 MB bucket usage); store generated `Scene Variants`, `Sanitized Assets`, and direct uploads in **Cloudflare R2** (10 GB free storage + $0.00 egress bandwidth forever). Updated in [ADR-0001](../../../docs/adr/0001-supabase-for-multi-tenant-auth-db-storage.md).
2. **Dual-Mode `Copywriting Engine Adapter` (`cli_queue` Default Now → 1-Switch `direct_api` for Production)**: Use the local CLI worker queue (`pnpm jobs -- claim-next` / `complete` over cloud API endpoints with the 48-image Sharp contact sheet) right now so copywriting costs $0 in API fees during development/pilot, with a single environment/workspace switch (`COPYWRITING_MODE="direct_api"`) to run in-process against Gemini/OpenAI APIs in production. Recorded in [ADR-0003](../../../docs/adr/0003-dual-mode-copywriting-adapter-cli-and-api.md).
3. **Central Server API + Workspace `Credit Wallet` (No BYOK)**: Do not include BYOK. All cloud AI calls use central platform API keys, and each `Workspace` has a **`Credit Wallet`** tracking its monthly credit allowance, top-up credit balance ("Add More Credits" when monthly credits run low), and a real-time usage ledger showing exact credits consumed per `Scene Variant` and `Listing Draft`.
4. **End-to-End 3-Step Operator Loop**: (1) Ingest via Chrome Extension `Bulk Harvest Queue`, in-page 1-click pill, or web-app image drag-and-drop; (2) Generate zero-fluff `Listing Draft` + 4 metadata-scrubbed `Scene Variants`; (3) Review side-by-side, 1-click sync to 13-column Google Sheets, and download ZIP of `Sanitized Assets`.
