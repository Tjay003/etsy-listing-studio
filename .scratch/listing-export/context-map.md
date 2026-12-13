# Context Map: listing-export

For builders: read this, `AGENTS.md`, [`spec.md`](./spec.md) and your ticket. You should not need to explore the repo again. Line numbers are at commit `0dd53be`.

## Run & verify (local only)

- **Never use `.env.local` for data or tests.** It points at production Supabase and the real R2 bucket. Use local Supabase (`corepack pnpm db:start`, API `127.0.0.1:55421`) and the verify skill, which blanks `.env*` keys for you.
- After adding SQL: `corepack pnpm db:migrate:local`, then `corepack pnpm db:types` (writes `src/lib/database.types.ts` from the local DB).
- Fast checks: `corepack pnpm typecheck`, `corepack pnpm lint`, `corepack pnpm vitest run <file>`. Pre-push gate: `corepack pnpm check`.
- Integration tests (need local Supabase): `corepack pnpm vitest run tests/integration/<file>`.
- Verify journey: `node .claude/skills/verify-etsy-studio/scripts/launch.mjs`, then `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-export`. The app runs on `127.0.0.1:3099`.
- PowerShell: quote route-group and bracket paths, for example `"src/app/(app)/catalog/catalog-client.tsx"`, `"src/app/api/workspaces/[workspaceId]/export/sheets/route.ts"`.
- Production schema: `npx supabase db push` (CLI is logged in). This is the owner's step, after ticket 01 and before merging 02+.

## Shared-file ownership (sequential edits)

| File | Tickets, in order |
| --- | --- |
| `supabase/migrations/*` | 01 only (no other schema work in parallel) |
| `src/services/scene-generation-service.ts` | 01 (type) → 02 → 03 |
| `src/components/studio/scene-studio-pane.tsx` | 02 → 03 |
| `src/services/scene-prompt-service.ts` | 02 |
| `src/components/studio/copywriter-pane.tsx` | 06 → 04 |
| `src/app/(app)/catalog/catalog-client.tsx` | 06 → 07 |
| `src/app/(app)/sheets/sheets-client.tsx` | 05 → 07 → 10 |
| `src/services/google-sheets-sync-service.ts` | 05 → 06 → 10 → 11 |
| `src/services/product-status-service.ts` | 05 |
| `src/lib/export/google-apps-script-template.ts` | 10 → 11 |
| `src/services/listing-pack-export-service.ts` | 01 (type) → 02 → 04 → 08 |
| `src/app/api/storage/[...key]/route.ts` | 09 |
| Verify journey `studio-approve-export.{md,mjs}` | 02 → 03 → 04 → 07 |

## Schema (ticket 01)

| What | Where |
| --- | --- |
| `scene_variants` table (no position, no alt text) | `supabase/migrations/20261110000001_core_schema.sql:113-131`; indexes `:132-133` |
| RLS policy covering all columns | `core_schema.sql:240-241` (`scene_variants_all`, `is_workspace_member`) |
| Latest migration (name new file after it) | `supabase/migrations/20261213000001_jobs_product_index.sql` → new `20261215000001_scene_variant_gallery_position_alt_text.sql` |
| Generated types | `src/lib/database.types.ts:442-517` (`scene_variants` Row/Insert/Update) |
| App record type | `src/services/scene-generation-service.ts:31-48` `SceneVariantRecord` |
| Export variant type | `src/services/listing-pack-export-service.ts:36-46` `ListingExportVariant` |
| SQL guardrail scan (no new functions, so no change) | `tests/unit/sql-security-guardrails.test.ts` |
| RLS regression | `tests/integration/rls-tenant-tables.test.ts` |
| Applied-migrations list (owner updates after push) | `MEMORY.md` "Applied Migrations" line |

## Gallery Order (ticket 02)

| What | Where |
| --- | --- |
| List scenes (newest first) | `scene-generation-service.ts:390-407` `listSceneVariants`; Studio loads it at `src/app/(app)/studio/_lib/load-studio-view.tsx:59` → `src/app/(app)/studio/[productId]/studio-view.tsx:370` (`initialVariants`) |
| Approve / un-approve | `scene-generation-service.ts:412-447` `setVariantApproval` (also syncs `edited_photos_ready`) |
| Generated insert (`approved: false`) | `scene-generation-service.ts:354-371` |
| Drop-back insert (`approved: true`, `preset_key: "external_i2i_upload"`) | `src/services/scene-prompt-service.ts:426-504` `uploadScrubbedScenesBatch` (record `:464-481`) |
| Scene routes | `src/app/api/workspaces/[workspaceId]/products/[productId]/scenes/route.ts` (GET list), `scenes/[variantId]/route.ts` (PATCH approve, DELETE), new `scenes/order/route.ts` (PUT) |
| Studio gallery card | `src/components/studio/scene-studio-pane.tsx:1668-1797`; wrong `#{idx + 1}` pill `:1729-1734`; preset tag `:1736-1741`; approve handler `:702-734`; `approvedCount` `:774`; variants state `:212`; `PRESET_OPTIONS` `:122-147` |
| Scene Preset names (server copy) | `src/services/image-provider-adapter.ts:62` `SCENE_PRESETS` (`name` field) |
| Old server ZIP order (make it follow Gallery Order) | `listing-pack-export-service.ts:228` and `:326` (`filter(approved)`, no sort) |
| Pure helpers (new) | `src/lib/domain/photo-order.ts`: `orderGalleryPhotos`, `galleryFileName`, `sceneLabel`, `ETSY_MAX_PHOTOS = 20` |
| Existing domain folder | `src/lib/domain/` (for example `item-numbering.ts` `formatItemNumber`) |
| Tests | `tests/integration/scene-api-routes.test.ts:150` (PATCH approval case to extend); new `tests/unit/photo-order.test.ts` |

## Alt Text (ticket 03)

| What | Where |
| --- | --- |
| PATCH route (today: requires `approved`) | `scenes/[variantId]/route.ts:9-38` |
| Service (new fn next to approval) | `scene-generation-service.ts` → `setVariantAltText` |
| Studio props (add `listingTitle`) | `scene-studio-pane.tsx:109-120`; passed from `studio-view.tsx:~370` (approved draft title, else latest, else product title) |
| Pure helpers (new) | `src/lib/domain/alt-text.ts`: `ALT_TEXT_MAX = 250`, `defaultAltText`, `resolveAltText` (uses `sceneLabel` from `photo-order.ts`) |
| Typed errors | `src/services/errors.ts` `ValidationError` → 400 via `src/lib/http-errors.ts` `toHttpError` |

## Browser Listing Export (tickets 04, 07, 08)

| What | Where |
| --- | --- |
| Bundle query (approved draft else latest + scenes) | `listing-pack-export-service.ts:85-121` `fetchBatchProductExportBundles` (keep; reused by the new data route) |
| Old ZIP builders (removed in 08) | `listing-pack-export-service.ts:210-288` `createListingPackZip`, `:290-383` `createBatchListingPacksZip`, `:123-208` `formatListingText`/`formatListingJson`; silent photo drop `:267`, `:362`; server re-scrub `:256-259` |
| Old routes (removed in 08) | `src/app/api/workspaces/[workspaceId]/products/[productId]/export/pack/route.ts` (returns buffer `:55`), `src/app/api/workspaces/[workspaceId]/export/batch-pack/route.ts` (returns buffer `:70`; zips whole workspace when no ids `:37-39`) |
| New data route | `src/app/api/workspaces/[workspaceId]/export/listing-data/route.ts` (POST `{ productIds }`, 1–50) |
| New client builder | `src/lib/export/listing-export.ts` (`buildListingSheet`, `buildListingExportZip`); must not import `sharp`, `server-only` or `node:*` |
| New metadata scan | `src/lib/jpeg-metadata.ts`; extract from `src/services/image-metadata-scrubber.ts:405-453` (`JpegSegment`, `parseJpegSegments`) and have the scrubber import it back |
| Scrub at write time (why the browser can trust stored bytes) | `scene-generation-service.ts:341-344`; `scene-prompt-service.ts:452-455` |
| Same-origin image URL | `/api/storage/${r2_key}`. Route `src/app/api/storage/[...key]/route.ts:31-120`. URL builders `src/services/storage-service.ts:127-130`, `:285-292`. `.env.example:19-21` (`R2_PUBLIC_BASE_URL` must stay unset) |
| Concurrency helper | `src/lib/run-pool.ts` `runPool(items, limit, worker)` |
| Browser JSZip precedent | `src/app/(app)/scrubber/page.tsx` |
| Studio `Pack (.zip)` | `src/components/studio/copywriter-pane.tsx:660-669` `handleDownloadPack`; button `:1524-1529` |
| Sheets page single pack / batch pack | `src/app/(app)/sheets/sheets-client.tsx:226-235` `handleDownloadSinglePack`, `:238-283` `handleDownloadBatchPack`; export card copy `:469` |
| Catalog batch bar | `src/app/(app)/catalog/catalog-client.tsx` selection state `:137`; batch buttons `~:1820-1910` (next to `Upload Scenes` `:1898-1906`); toasts via `showToast({ tone, title, detail })` |
| Item number / slug format | `listing-pack-export-service.ts:272-275`, `:304-307`; `src/lib/domain/item-numbering.ts` |
| Tests | `tests/unit/listing-pack-export-service.test.ts` (`:80`, `:147` old ZIP cases), `tests/integration/export-api-routes.test.ts` (`:201` pack, `:236` batch-pack, `:266` tenant isolation) |
| Verify journey | `.claude/skills/verify-etsy-studio/features/studio-approve-export.md`, `scripts/journeys/studio-approve-export.mjs`; index rows `SKILL.md:59`, `features/README.md:35` |

## Sheets: approved only and re-sync (tickets 05, 06)

| What | Where |
| --- | --- |
| Product loader for Sheets (approved ?? latest) | `src/services/product-status-service.ts:148-185` `loadSheetsProducts`; the fallback is `:180` |
| Row builder (13 columns) | `src/services/google-sheets-sync-service.ts:111-201` `build13ColumnPayload` (status map `:122-136`, fallbacks `:142-147`) |
| Single sync | `google-sheets-sync-service.ts:276-391` `syncProductToGoogleSheets` (draft pick `:310-318`, scenes `:321-325`, POST `:341-371` with 20 s timer `:343`, `last_synced_at` `:374-382`) |
| Batch sync | `google-sheets-sync-service.ts:393-497` `syncBatchToGoogleSheets` (30 s timer `:451`, payload `:453-457`, `last_synced_at` `:480-489`) |
| Sheets route (no `maxDuration`) | `src/app/api/workspaces/[workspaceId]/export/sheets/route.ts` |
| Sheets page loader | `src/app/(app)/sheets/page.tsx:12` |
| Sheets page pending/approved/sync | `sheets-client.tsx:105-108` pending, `:110-112` approved, `:193-223` `handleSyncPending` (all products when none pending `:201-203`), button label `:302-311`, row status `:548-556`, `:748-756` |
| Draft edit forces re-approval | `src/app/api/workspaces/[workspaceId]/products/[productId]/drafts/[draftId]/route.ts:52-64` |
| Approve | `.../drafts/[draftId]/approve/route.ts`; `src/services/copywriting-service.ts:1340-1379` `approveDraft` (also sets product `status`) |
| Product PATCH (price) | `src/app/api/workspaces/[workspaceId]/products/[productId]/route.ts:28-66` → `src/services/ingest-service.ts:859-897` `updateProduct` |
| Studio approve / price / sync | `copywriter-pane.tsx:536-546` `saveProductFields`, `:549-601` `handleApproveDraft`, `:628-657` `handleSyncGoogleSheets`, button `:1513-1519` |
| Catalog price save | `catalog-client.tsx:669-717` `handleSavePrice` |
| Tests | `tests/unit/google-sheets-sync-service.test.ts` (`:204` batch, `:281` query count), `tests/integration/sheets-batch-sync.test.ts:10`, `tests/integration/export-api-routes.test.ts:113` |

## Signed links + Apps Script v4 (tickets 09, 10, 11)

| What | Where |
| --- | --- |
| Storage route gate | `src/app/api/storage/[...key]/route.ts`: segment checks `:43-51`, session `:52-57`, key/workspace check `:59-68`, serve `:70-108` (`Cache-Control` `:106`) |
| New signing helper | `src/lib/storage-links.ts` (`node:crypto` HMAC-SHA256, timing-safe compare); env `STORAGE_LINK_SECRET` (add to `.env.example`) |
| Storage route tests | `tests/unit/storage-route.test.ts` |
| Webhook URL guard (SSRF) | `src/lib/apps-script-webhook.ts` `isAppsScriptWebhookUrl`, `fetchAppsScriptWebhook` (do not loosen) |
| Connection test (reads `status`) | `google-sheets-sync-service.ts:210-266` `testWebhookConnection` (status parse `:241-245`); route `export/sheets/test/route.ts` |
| Template (TS constants) | `src/lib/export/google-apps-script-template.ts:6-20` `SCHEMA_COLUMNS`, `:22-30` statuses |
| Template (script text) | same file: header comment `:35-68`, `doPost` `:70-114`, `doGet` `:116-123`, script `SCHEMA_COLUMNS` `:125-139`, `processListingSync` `:185-216`, `ensureHeaderRow` (empty sheet only) `:218-246`, `formatItemRow` (13 values) `:274-304`, `syncSingleItem` `:306-352`, `applyColumnFormatting` `:368-389`, `sortSheetByItemNumber` `:391-398` |
| Where Operators see the script | `src/app/(app)/sheets/page.tsx:3,20` passes `GOOGLE_APPS_SCRIPT_TEMPLATE`; `sheets-client.tsx:348` `View Apps Script`; modal `:914-963` (instructions `:946-955`, copy button `:122-127`) |
| Template tests | `tests/unit/google-apps-script-template.test.ts` (string checks only today); new `tests/helpers/apps-script-sandbox.ts`, new fixture `tests/fixtures/apps-script-v3.gs.txt` |

## Glossary terms to add (`GLOSSARY.md`, Image & Asset Pipeline)

- **Gallery Order** and **Main Photo**: ticket 02.
- **Alt Text**: ticket 03.
- **Listing Export**: ticket 04.
- Keep existing words: Operator, Workspace, Shop Profile, Source Product, Listing Draft, Scene Variant, Scene Preset, Sanitized Asset.
