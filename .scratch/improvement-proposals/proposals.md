# Improvement Proposals: Etsy Listing Studio

**Status:** `needs-triage`. P09, P18, P23, P25 and P28 are fixed on branch `fix/top-five-proposals` (2026-12-13): `586e3e0` P09, `a3aad1a` P18, `d187a83` P23, `3c55e32` P25, `b1788f4` P28. Ticketed 2026-12-13 in `issues/01`–`13`: P21, P26, P16, P10, P20, P01, P02, P12, P13, P15, P17, P24, P30 (in that order). Parked by the owner for now: the `spec first` items P03, P04, P07, P11, P14, P19, P27, P29 and the `grill` items P05, P06, P08, P22.
**Date:** 2026-12-13
**Method:** Code walk of `src/app/**`, `src/components/**`, `src/services/**`, `src/cli/**`, `extension/**`, `supabase/migrations/**` and `tests/**`, plus a read-only browser tour of the isolated verify instance (local Supabase, port 3099). The tour took desktop (1440 px) and mobile (390 px) screenshots of 9 pages. It also probed for unlabeled fields, unnamed buttons and horizontal overflow. Evidence: `.verify-evidence/2026-12-13T01-22-26-426Z-proposals-tour/` (screenshots + `probe.json`, gitignored).
**Excluded on purpose:** everything already ticketed in `.scratch/*/issues/` (including `audit-hardening` 18/21/23, `discord-error-tracking` 01–03, `etsy-listing-helper` 01–04, `verify-findings` 01–04), plus the items the owner already knows about: the `/admin` 1,000-row cap, the `style` hydration warning, the Catalog checkbox `aria-label`s, EXIF on raw supplier photos, ticket 23, and the Node 22 upgrade.

## Summary

The pipeline works end to end, but a few quiet bugs can put wrong data in front of buyers or cost sellers credits. The biggest one: Studio fills in a $24.00 price nobody typed and saves it when the seller clicks Approve. Next, Catalog, Studio and Sheets load whole-workspace tables that Supabase silently cuts at 1,000 rows. Once a workspace passes 1,000 draft versions, products that already have copy can show as "unbuilt", and One-Shot would pay to write their copy again. On the security side, the Sheets "Test connection" route fetches any URL a signed-in user gives it and echoes the response back. On reliability, the export ZIPs are built in memory and returned in one response, so they will hit Vercel's 4.5 MB response cap once a pack has a few real photos. The repo's own ticket 07 names that cap. Also, the default $0 worker (`pnpm jobs:worker --api-url`) exits on its first network error. The best new features close the gap between "copy is ready" and "listing is live on Etsy": Etsy character rules, photo order, a pricing helper, bulk price and status, and a visible "worker online" signal.

### Top 5 to do first

1. **P09: Stop the $24.00 default price from being saved on Approve.** Next step: `direct ticket`.
2. **P18: Make the status queries per-product so the 1,000-row cap can't trigger paid re-generation.** Next step: `direct ticket`.
3. **P25: Lock the Sheets webhook test and sync to Google Apps Script URLs (SSRF).** Next step: `direct ticket`.
4. **P19: Move export ZIPs off the 4.5 MB function response.** Next step: `spec first`.
5. **P23: Keep the CLI worker alive through network errors.** Next step: `direct ticket`.

---

## New features

### P01: Enforce Etsy's character rules for titles and tags
- **What:** Add Etsy's allowed-character rules to the draft validator and the copy prompt. Tags may only use letters, numbers, spaces, `-`, `'`, `™`, `©`, `®`. In titles, `%`, `:`, `&` and `+` may each appear only once.
- **Evidence:** `src/lib/domain/contracts.ts:209-345` checks only length, count, duplicates, banned phrases and price. The prompt rules at `src/lib/copywriting/prompts.ts:18-20` cover length only. The `quality-eval.ts` scorecard has no character check either. The rule text comes from Etsy's Open API v3 `createDraftListing` docs as I remember them. Confirm the current wording before building.
- **Value:** Sellers paste copy into Etsy and hit a form error ("tag contains invalid characters") after the copy was "approved". Catching it in Studio saves a round trip on every bad listing.
- **Effort:** S
- **Risk:** Low. A false block on a valid title would annoy sellers, so follow CODING_STANDARDS §5: pair each rule with an allowed and a blocked test in `tests/unit/contracts.test.ts`.
- **Next step:** `direct ticket`

### P02: Show whether a worker is online, and nudge when jobs sit queued
- **What:** Show a small "Worker online / offline" badge next to the Queue button and in the Copywriter flow modal. If a job stays queued for 60 s with no worker online, show a nudge that links to the worker setup.
- **Evidence:** `src/services/worker-token-service.ts:128-131` already writes `last_used_at` on every worker call (the worker polls every 5 s). It is only shown in the Settings token list (`src/app/(app)/settings/settings-client.tsx:559`). The flow modal only says "waiting for worker to claim" (`src/components/studio/copywriter-flow-modal.tsx:667`). In my tour, Catalog showed `Queue 1/1` with a job left queued and no hint why (`desktop-catalog.png`).
- **Value:** `cli_queue` is the default, $0 mode. The most common "it's stuck" case is simply "the worker isn't running". Sellers would see that at once instead of waiting.
- **Effort:** S–M
- **Risk:** Low. Caveat: the direct-DB worker (`pnpm jobs:worker` without `--token`) never touches tokens, so it needs its own heartbeat (for example, recent `claim-next` activity).
- **Next step:** `direct ticket`

### P03: Photo order and main thumbnail for exports
- **What:** Let the seller drag approved scenes into order and pick the main photo. Export files as `01-…jpg`, `02-…jpg` in that order. Warn when a listing has more photos than Etsy allows.
- **Evidence:** `scene_variants` has no position column (`supabase/migrations/20261110000001_core_schema.sql:113-130`). The export query has no `order` (`src/services/listing-pack-export-service.ts:100-104`), so `scene-01`, `scene-02` follow whatever order Postgres returns (`:261-263`, `:355-357`). Studio lists scenes newest first (`src/services/scene-generation-service.ts:400`).
- **Value:** Etsy uses photo 1 as the search thumbnail, the most important image a seller uploads. Today the ZIP order is random, so sellers re-sort by hand on every listing.
- **Effort:** M (migration + drag UI + export change)
- **Risk:** Low. It needs a migration, so don't run it in parallel with other schema work.
- **Next step:** `spec first`

### P04: Bulk "Set price" and "Mark published" in the Catalog batch bar
- **What:** Add two batch actions for selected rows: set the quotation price, and change status (Published / Archived).
- **Evidence:** Price can only be edited one row at a time (`src/app/(app)/catalog/catalog-client.tsx:763-800`, `:2324-2328`). Catalog has a "Published" filter (`:628`), but no web control sets `status = "published"`. The only planned setter is the extension's Etsy Helper (already ticketed: `.scratch/etsy-listing-helper/issues/02-extension-etsy-helper-tab.md`).
- **Value:** Sellers price whole batches the same way and need the "Published" tab to mean something without installing the extension helper.
- **Effort:** S–M
- **Risk:** Low.
- **Next step:** `spec first`

### P05: Suggested price from the supplier cost
- **What:** Next to the price field, show a suggested price and margin based on supplier price, shipping, Etsy fees and a shop-level markup rule.
- **Evidence:** `supplier_price` is harvested and stored as text (`core_schema.sql:83`). `quotation_price` is free text. There is no fee or margin logic anywhere in `src/` (grep for markup/margin/fee found nothing). Today the field defaults to a made-up $24.00 (see P09).
- **Value:** Pricing is the one field the app leaves fully manual, and the one most tied to the seller's profit.
- **Effort:** M
- **Risk:** Medium. Wrong fee assumptions mislead sellers. Show the formula, and keep the result a suggestion only.
- **Next step:** `grill`. Open questions: (1) Which currency? Supplier prices may be USD while the shop sells in another currency. (2) Where does shipping cost come from (harvested, or set per shop)? (3) Which Etsy fees to model (transaction, payment processing, listing, Offsite Ads), and per seller country?

### P06: Fill more Etsy fields from the Evidence Ledger (alt text, materials)
- **What:** Extend the Listing Draft with grounded extras the Etsy form asks for: a short alt text for each approved photo and a materials list. Fill them only from verified evidence.
- **Evidence:** `listing_drafts` stores only title, description, tags and category (`core_schema.sql:155-175`). The Evidence Ledger already holds verified facts. The prompt forbids guessing materials unless they are printed or in the specs (`src/lib/copywriting/prompts.ts:7`). That grounding rule is what makes this safe to automate.
- **Value:** Less typing per listing in Etsy. Alt text also helps accessibility for buyers.
- **Effort:** M–L (schema, prompt, validator, Studio UI, export, Sheets columns)
- **Risk:** Medium. It touches the draft contract and the Sheets column layout.
- **Next step:** `grill`. Open questions: (1) Which fields are worth it (alt text, materials, primary color, dimensions)? (2) Should the Etsy Helper extension ticket fill them too? (3) Can a new Sheets column be added without breaking sellers' existing Apps Script tabs?

### P07: Warn about near-duplicate listings in a shop
- **What:** When a draft is approved, warn if another listing in the same shop has a near-identical title or shares most of its tags. On photo drop, warn when the main photo looks like an existing product's reference image.
- **Evidence:** Harvest only blocks exact duplicates by `source_key` (`src/services/ingest-service.ts:151-157`). Photo drops get a random key (`:522`), so the same item dropped twice becomes two products. My tour catalog had five near-identical items with no warning (`desktop-catalog.png`; these came from test runs, but a seller can make the same mistake).
- **Value:** Near-duplicate listings compete with each other in Etsy search and waste listing fees.
- **Effort:** M
- **Risk:** Low (warnings only).
- **Next step:** `spec first`

### P08: Etsy seller-policy fit check (how the item is made or sourced)
- **What:** Add a per-product or per-shop declaration of how the item is made (made by me, designed by me with a production partner, sourced craft supply), with guidance on what Etsy allows. Optionally block export when the answer doesn't fit.
- **Evidence:** The product's main input is supplier listings (ADR-0002, `GLOSSARY.md` "Source Product"). There is no field or copy about production partners or Etsy's selling rules anywhere in `src/`, `docs/` or the specs (grep found nothing). Etsy's policy limits reselling finished items the seller didn't make or design. I did not re-check the current policy text, so confirm it.
- **Value:** It protects sellers from listing removal or shop suspension, the worst outcome this tool could contribute to.
- **Effort:** S–M
- **Risk:** Product and positioning risk more than technical risk. The wording needs owner sign-off.
- **Next step:** `grill`. Open questions: (1) Which seller types is the product for (print-on-demand, designed-by-me with a partner, craft supplies)? (2) Should the app warn, or block export? (3) Should the copy prompt add Etsy's production-partner wording?

---

## UI / UX fixes

### P09: Studio defaults the price to $24.00 and saves it on Approve
- **What:** Studio pre-fills the price with "24.00" when the product has none. Approve (and Sync to Sheet) then writes that value to the product. Start the field empty, and ask for a price (or confirm "no price yet") before saving.
- **Evidence:** `src/components/studio/copywriter-pane.tsx:112-113` (`product?.quotation_price || "24.00"`). Approve PATCHes `quotation_price` and `status: "approved"` at `:563-571`. Sync saves it again at `:617-621`. Observed: product #005 shows "+ Add Price" in Catalog (`desktop-catalog.png`) but "Price $ 24.00" in Studio (`desktop-studio-7840367f-….png`). Second bug in the same call: the PATCH ends in `.catch(() => {})`, so if it fails the draft is approved but the product stays `draft`, with no message.
- **Value:** It prevents wrong prices reaching the seller's Sheet and, through the Etsy Helper, the live listing.
- **Effort:** S
- **Risk:** Low.
- **Next step:** `direct ticket`

### P10: Copy checklist shows hard-coded green checks
- **What:** The banner above the editor always shows "✓ 0 banned phrases" and "✓ Category set", even when the category is empty. Compute both from the validator.
- **Evidence:** `src/components/studio/copywriter-pane.tsx:926-933` render a `<Check>` icon with no condition. Observed in both Studio screenshots: "✓ Category set" next to an empty Category field. The validator already reports `missing_category` and `shop_banned_phrase_in_copy` (`src/lib/domain/contracts.ts:249-290`).
- **Value:** Sellers trust that checklist. A false green check is worse than no check.
- **Effort:** S
- **Risk:** Low.
- **Next step:** `direct ticket`

### P11: Sheets sync sends unapproved and empty rows, and misses edits
- **What:** "Sync pending rows" sends every product never synced before, approved or not. Sync only approved listings by default. Mark a row pending again when its draft or price changes after the last sync. Link "Open Google Sheets" to the seller's actual sheet.
- **Evidence:** `pendingRows` means "never synced" (`src/app/(app)/sheets/sheets-client.tsx:105-108`). Both sync paths use "approved draft, else latest draft" (`src/services/google-sheets-sync-service.ts:300`, `:446-447`), so unapproved copy reaches the sheet. Products with no draft send empty rows. "Open Google Sheets" points to `https://docs.google.com/spreadsheets` (`:529`). Observed: `desktop-sheets.png` offers "Sync 5 pending rows" while showing "0 approved listings", and the page subtitle says "Approved listings go to the Google Sheet".
- **Value:** The seller's sheet is their publishing to-do list. Junk rows and stale rows there lead to wrong listings.
- **Effort:** S–M
- **Risk:** Low. Some sellers may want drafts in the sheet, hence the open questions.
- **Next step:** `spec first`. Open questions: (1) Should drafts ever sync (maybe behind a toggle)? (2) Should the Apps Script store the sheet URL so the app can link to it?

### P12: Label the Studio editor fields, Harvest URL box and Catalog search
- **What:** Tie the visible headings to their fields with `<label htmlFor>` or `aria-labelledby`.
- **Evidence:** The `probe.json` tour found unlabeled fields: Studio title textarea, category input, description textarea and "+ Add tag" input (4 on every Studio page); the Harvest URL textarea; and the Catalog search input. Headings like "ETSY SEO TITLE" are plain text, not labels. This is separate from the known Catalog checkbox ticket (`verify-findings/03`).
- **Value:** Screen-reader users can't tell which field is which. It also lets Playwright journeys use `getByLabel`.
- **Effort:** S
- **Risk:** Low. Follow `ui-color-guard` and `tailwind-classes` (no visual change needed).
- **Next step:** `direct ticket`

### P13: Replace native `confirm()` and `alert()` with the app's dialog and toasts
- **What:** Use `<ConfirmDialog />` for destructive confirms and the toast system for errors.
- **Evidence:** `src/app/(app)/settings/settings-client.tsx:171` (revoke token), `src/components/studio/copywriter-pane.tsx:291`, and `src/components/studio/scene-studio-pane.tsx:722`, `:729`, `:748` (discard scene, error alerts). Catalog already moved to `ConfirmDialog` (`MEMORY.md`).
- **Value:** Consistent look, keyboard focus and dark mode. Native alerts also block the page and break Playwright runs unless they are handled.
- **Effort:** S
- **Risk:** Low.
- **Next step:** `direct ticket`

### P14: Mobile: copy is buried in Studio, and titles are squeezed in Catalog
- **What:** On phones, add a "Copy | Scenes" switch at the top of Studio. In Catalog mobile rows, make the whole row open Studio and move Details and Trash into a small menu so the title gets the width.
- **Evidence:** `mobile-studio-7840367f-….png`: the copy editor starts only after Scene Studio, Batch Drop and Scene variants, about 1,200 px down. `mobile-catalog.png`: titles are cut to two words ("Verify brass…") because three action buttons share the row.
- **Value:** Reviewing copy on a phone is a natural "on the go" task. Today it takes long scrolling and guessing at titles.
- **Effort:** M
- **Risk:** Low–Medium. Layout work across two big components; keep the token and guard rules.
- **Next step:** `spec first`

### P15: Remove stale "trial quota" copy and dead trial code
- **What:** Update Settings text to talk about credits, not the retired trial. Delete the unused trial-quota helper and rename the banner state.
- **Evidence:** `src/app/(app)/settings/settings-client.tsx:208` ("cloud trial quota") and `:755` ("cloud trial credits"). ADR-0004 retired the trial counter. `consumeWorkspaceTrialQuota` (`src/services/copywriting-service.ts:102-140`) has no callers. `TRIAL_QUOTA_EXCEEDED` is still mapped in `src/lib/http-errors.ts:51` and used as a state name in `copywriter-pane.tsx:122`, `:336`.
- **Value:** Accurate copy for sellers, and less dead code for agents to misread.
- **Effort:** S
- **Risk:** Low. Leave the DB columns and RPC alone, or drop them in a separate migration.
- **Next step:** `direct ticket`

### P16: Return to the page the user asked for after sign-in
- **What:** When the middleware sends a signed-out user to `/sign-in`, keep the target path (for example `?next=/studio/…`) and go there after login. Only allow same-origin paths.
- **Evidence:** `src/middleware.ts:28-33` sets the path to `/sign-in` and clears the query. After login, users always land on `/catalog` or `/credits` (`src/services/user-profile-service.ts:112-115`).
- **Value:** Links to a Studio product (shared in Discord, or from worker logs) work after the session expires.
- **Effort:** S
- **Risk:** Low, if the redirect is limited to relative paths (otherwise it becomes an open redirect).
- **Next step:** `direct ticket`

### P17: Inline hex status colors slip past the token guard
- **What:** Move the Catalog stage-dot colors to tokens, and extend `ui-color-guard` to flag `"#hex"` string literals in `.tsx`.
- **Evidence:** `src/app/(app)/catalog/catalog-client.tsx:607` (`#A8A29E`) and `:615` (`#0F766E`) reach the DOM through `style={{ background: stage.bg }}` (`:1744`). The guard only scans class names (`tests/unit/ui-color-guard.test.ts`, the `HEX_CLASS`/`PALETTE_CLASS` regexes). The scene preset swatches in `src/components/studio/scene-studio-pane.tsx:125-143` are decorative; allowlist them or move them to tokens.
- **Value:** Status colors that flip correctly in dark mode, and a guard that can't be bypassed by accident.
- **Effort:** S
- **Risk:** Low.
- **Next step:** `direct ticket`

---

## Reliability & performance

### P18: Status queries are workspace-wide and silently capped at 1,000 rows
- **What:** Catalog, Studio and Sheets load whole tables to work out "latest draft / latest job / scene count" in JavaScript. Replace them with per-product queries: a view or RPC using `DISTINCT ON (product_id)`, SQL counts, and a filter on the active shop.
- **Evidence:** `supabase/config.toml:19` sets `max_rows = 1000`.
  - Catalog: `src/app/(app)/catalog/page.tsx:37-41` loads every draft version in the workspace (all shops), newest version first. `:42-48` loads every job ever made. `:49-56` load full rows only to count them. Past 1,000 draft rows, products with only low version numbers lose their draft, so they count as "unbuilt" (`catalog-client.tsx:1012-1019`). One-Shot / Batch Generate would then write copy for them again (paid in `direct_api`).
  - Studio: `src/app/(app)/studio/_lib/load-studio-view.tsx:86-95` loads every image row and every draft in the workspace on each Studio page, just to draw the rail. A chosen thumbnail can drop out past the cap.
  - Sheets: `src/app/(app)/sheets/page.tsx:20-29` loads `select("*")` of all drafts and scenes, then filters per product in a nested loop.
  - Poll: Catalog calls `GET /jobs` every 2.5 s while any job is active (`catalog-client.tsx:584-589`). That runs `select("*")` over all jobs (`src/services/copywriting-service.ts:240-266`).
  - Indexes: only `jobs (workspace_id, status)` exists (`core_schema.sql:153`). There is none on `jobs.product_id` or `listing_drafts.product_id`.
  - Related small bug in the same function: the search text goes straight into `.or(...)` (`src/services/ingest-service.ts:761-766`), so a comma or bracket in a search likely breaks the filter (not reproduced).
- **Value:** Correct badges at any size, no accidental paid re-generation, and much lighter page loads and polls. Not reproduced at scale; this follows from the config and the code.
- **Effort:** M
- **Risk:** Medium. Status badges drive batch actions, so add an integration test with more than 1,000 drafts. It needs a migration (view/RPC + indexes).
- **Next step:** `direct ticket`

### P19: Export ZIPs will exceed Vercel's 4.5 MB response limit
- **What:** Four routes build a ZIP in memory and return it in one response. Build ZIPs in the browser (as the Cleaner already does), or write them to R2 and return a short-lived download link.
- **Evidence:** `src/app/api/workspaces/[workspaceId]/export/batch-pack/route.ts:70`, `products/[productId]/export/pack/route.ts:55`, `products/[productId]/scenes/download/route.ts:17`, `scene-prompts/batch-download/route.ts:154`. Ticket `audit-hardening/07` states "Vercel Functions cap request and response bodies at 4.5 MB" and fixed the Cleaner by zipping in the browser, but left these routes. Batch pack with no `productIds` zips every product in the workspace.
- **Value:** "Export listing packs" is the last step of the pipeline. A few real 1–3 MB scenes will break it in production.
- **Effort:** M
- **Risk:** Medium. Browser zipping keeps the server simple but moves memory use to the seller's device; R2 links add object cleanup. The scrub-on-export step must stay server-side or move to upload time.
- **Next step:** `spec first` (pick browser ZIP vs R2 link; keep the "re-verify 0 EXIF" guarantee).

### P20: Batch Sheets sync makes two queries per product, one after another
- **What:** Load drafts and scenes for all products in one query each, then build rows.
- **Evidence:** `src/services/google-sheets-sync-service.ts:436-452` runs a draft query and a scene query inside the per-product loop. A batch helper already exists: `fetchBatchProductExportBundles` (`src/services/listing-pack-export-service.ts:~90-105`).
- **Value:** "Sync all" on 200 products goes from 400 round trips to 2. That's fewer timeouts on the 300 s route.
- **Effort:** S
- **Risk:** Low.
- **Next step:** `direct ticket`

### P21: Batch actions send every request at once and hide failures
- **What:** Run batch enqueues through a small pool (3–4 at a time). Show an honest summary, for example "12 queued, 3 failed (not enough credits)".
- **Evidence:** `src/app/(app)/catalog/catalog-client.tsx:1032-1052` (Batch Generate) and `:1086-1111` (Copy + I2I) fire `Promise.allSettled` over all targets at once. The toast is always `tone: "ok"`, even when 0 succeed. In `direct_api` workspaces each POST runs the cloud call inside the request (`src/services/copywriting-service.ts:202-231`), so 50 selected products means 50 parallel functions, each running up to 240 s.
- **Value:** Fewer provider 429s and timeouts, and sellers know which items failed and why.
- **Effort:** S
- **Risk:** Low. It overlaps with ticket 18 (server Auto-Build) only on the Cloud path.
- **Next step:** `direct ticket`

### P22: Storage only grows, and one workspace can block uploads for everyone
- **What:** Delete R2 objects when built records are reset. Add a "delete forever" (or auto-purge after N days) for Trash. Track usage per workspace instead of only bucket-wide.
- **Evidence:** `resetBuiltRecords` deletes `scene_variants` rows but never their objects (`src/services/copywriting-service.ts:1534-1600`). Compare `deleteSceneVariant`, which does (`src/services/scene-generation-service.ts:452-481`). Trash has no permanent delete. The upload guard compares bucket-wide totals for all tenants (`src/services/storage-service.ts:191-237`). The guard re-lists the whole bucket every 5 minutes per instance (`:149`).
- **Value:** Keeps the platform inside R2's free tier for longer, and stops one heavy seller from blocking everyone's uploads with "safety limit reached".
- **Effort:** M
- **Risk:** Medium. Deleting objects is irreversible; scope by `workspaces/<id>/products/<id>/` prefixes.
- **Next step:** `grill`. Open questions: (1) Per-workspace storage quota, and how big? (2) Auto-purge Trash after how many days? (3) Should the Platform Admin see storage per workspace in `/admin`?

### P23: The CLI worker exits on its first network error
- **What:** Wrap `claim-next` in try/catch with backoff (5 s up to 60 s) and keep looping, as the downloadable worker already does.
- **Evidence:** `src/cli/worker.ts:778-782`: the HTTP worker's `claim-next` call is outside any try. One failed fetch (Wi-Fi blip, Vercel 5xx, cold start) throws out of `runHttpWorker`, and the process exits (`:882-894`). The direct-DB loop has the same gap at `:703`. The standalone script handles it (`src/lib/standalone-worker-script.ts:253-264`, `[poll error]`). The ticket 23 branch (`feat/ticket-23-sandbox-worker`) still has the same unguarded call.
- **Value:** `cli_queue` is the default $0 path. A worker that dies quietly leaves every new job "Queued" until the seller notices.
- **Effort:** S
- **Risk:** Low. Coordinate with the ticket 23 branch to avoid a merge conflict.
- **Next step:** `direct ticket`

### P24: The extension's bulk queue can stall with no recovery
- **What:** On service-worker start, reset items stuck in `opening_tab`, `scraping` or `uploading` (older than a few minutes) to `queued`. Use `chrome.alarms` to resume a running queue.
- **Evidence:** `extension/background.js:362` only picks items with `status === "queued"`. Items left mid-flight (`:372`, `:403`, `:409`) are never picked up again. "Retry failed" only resets `failed` items (`:595-606`). The next item is scheduled with `setTimeout` (`:443-445`) inside an MV3 service worker, which Chrome may stop. `manifest.json` asks for the `alarms` permission, but nothing uses `chrome.alarms`.
- **Value:** Bulk harvest is the entry point of the pipeline. A queue that silently stops at item 7 of 40 is a top friction point.
- **Effort:** S–M
- **Risk:** Low. Extension-only change; bump the bridge version.
- **Next step:** `direct ticket`

---

## Security

### P25: Sheets webhook test fetches any URL and echoes the response (SSRF)
- **What:** Only allow Google Apps Script web-app URLs (`https://script.google.com/macros/s/…/exec`, with redirects only to `script.googleusercontent.com`). Never echo the remote body back; return a status and a short message.
- **Evidence:** `src/app/api/workspaces/[workspaceId]/export/sheets/test/route.ts:11-21` takes any `webhookUrl` from the request body, with no scheme or host check. `testWebhookConnection` does a GET with `redirect: "follow"` (`src/services/google-sheets-sync-service.ts:221-225`). It returns the parsed body as `details` on success, and the raw body text in `message` on failure (`:229-247`). Any signed-in user can call it, and sign-up is open through Discord. Saved webhook URLs are only checked for `https://` (`src/services/shop-profile-service.ts:25-28`), and sync errors also echo the body (`google-sheets-sync-service.ts:346-348`). I did not try to exploit it.
- **Value:** It closes a full-read server-side request path from the Vercel function into whatever that network can reach.
- **Effort:** S
- **Risk:** Low. Sellers with a custom webhook (not Apps Script) would be blocked; the app ships an Apps Script template, so that should be rare.
- **Next step:** `direct ticket`

### P26: Add baseline security headers
- **What:** Add `headers()` in `next.config.mjs`: `X-Frame-Options: DENY` (or CSP `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and a tight `Permissions-Policy`. Roll out a CSP later, in report-only mode first.
- **Evidence:** `next.config.mjs` defines no headers, and there is no `vercel.json`. `/admin` has one-click credit grant buttons that another site could frame (clickjacking). `/api/storage/[...key]` serves user-uploaded files, where `nosniff` matters.
- **Value:** Cheap defence in depth for the admin page and stored uploads.
- **Effort:** S
- **Risk:** Low for these headers. CSP needs care (Discord avatars, R2 and CDN images, inline styles), hence report-only first.
- **Next step:** `direct ticket`

### P27: Narrow the extension's "all websites" permissions
- **What:** Replace `https://*/*` and `http://*/*` in `host_permissions` with `optional_host_permissions`. Request a site only when the seller first clips from it, or use the already-declared `activeTab` for clipping from the current tab.
- **Evidence:** `extension/manifest.json` `host_permissions` include `"https://*/*"` and `"http://*/*"` next to the specific AliExpress and Studio hosts. Chrome shows these as "Read and change all your data on all websites" at install time.
- **Value:** A less scary install prompt for sellers, a smaller blast radius if the extension is ever compromised, and an easier Chrome Web Store review.
- **Effort:** M
- **Risk:** Medium. The Universal Clipper (`extension/sidepanel.js:747`, `:912`) fetches images cross-origin, so test those flows.
- **Next step:** `spec first`. Open question: is publishing to the Chrome Web Store planned? That decides how strict to be.

---

## DX & testing

### P28: Stop tests from picking up production secrets
- **What:** In `tests/helpers/setup.ts`, fail fast if any Supabase URL isn't `127.0.0.1` or `localhost`, and blank the paid keys (`R2_*`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `DISCORD_*`). Move the `.env.local` load in `src/cli/jobs.ts` into the CLI entry point only.
- **Evidence:** `src/cli/jobs.ts:9` runs `dotenv.config({ path: ".env.local" })` when the module is imported. `tests/unit/cli-jobs.test.ts:2` imports it, so hosted keys that `setup.ts` doesn't set end up in that test's environment. `tests/helpers/setup.ts:17-22` uses `??=`, so a hosted `SUPABASE_URL` already in the shell wins. Project memory says "never run tests in the main checkout" for this reason.
- **Value:** Any agent or human can run `pnpm test` anywhere without risk to production data or paid APIs.
- **Effort:** S
- **Risk:** Low.
- **Next step:** `direct ticket`

### P29: One worker implementation instead of two
- **What:** Generate the downloadable `etsy-worker.mjs` from the same source as `src/cli/worker.ts` (for example an esbuild bundle at build time), or put both behind one shared contract test.
- **Evidence:** `src/lib/standalone-worker-script.ts` is a 420-line JavaScript string template. `src/cli/worker.ts` is 896 lines of separate code. They have already drifted: only the standalone one survives poll errors (P23).
- **Value:** Fixes land once. Ticket 23's sandbox flags can't be missed in one copy.
- **Effort:** M
- **Risk:** Medium. The standalone file must stay dependency-free for sellers. Do it after ticket 23 merges.
- **Next step:** `spec first`

### P30: Add a verify journey for Approve → Sheets → ZIP, plus a local static gate
- **What:** Add a `studio-approve-export` journey to the verify skill: approve a draft, check the product's price and status in the DB, export a pack, and check the ZIP contents and order. Add a `pnpm check` script (lint + typecheck + unit) for a pre-push hook while GitHub Actions is off.
- **Evidence:** Current journeys cover harvest, catalog trash, studio queue, scrubber and admin (`.claude/skills/verify-etsy-studio/SKILL.md`). None covers approve or export, which is where P09, P10, P11 and P19 live. Project memory (2026-12-01) says the CI workflow was disabled after `startup_failure` runs.
- **Value:** It catches regressions in the money step (price and export) before sellers do.
- **Effort:** S–M
- **Risk:** Low. Sheets sync needs an https webhook, so assert on the ZIP and DB, or stub the webhook.
- **Next step:** `direct ticket`

---

## Counts

| Section | Proposals |
|---|---|
| New features | 8 (P01–P08) |
| UI / UX fixes | 9 (P09–P17) |
| Reliability & performance | 7 (P18–P24) |
| Security | 3 (P25–P27) |
| DX & testing | 3 (P28–P30) |
| **Total** | **30** |
