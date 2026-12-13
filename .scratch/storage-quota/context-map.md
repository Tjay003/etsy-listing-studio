# Context Map: storage-quota

Written for builders. Read this plus `AGENTS.md`, [`spec.md`](./spec.md) and your ticket; don't re-explore. Line numbers are at commit `0dd53be`.

## Run & verify
- Install / dev: `corepack pnpm install`, `corepack pnpm db:start` (Docker, local Supabase on 127.0.0.1:55421)
- After adding SQL: `corepack pnpm db:migrate:local`, then `corepack pnpm db:types` (regenerates `src/lib/database.types.ts`)
- Fast checks: `corepack pnpm typecheck`, `corepack pnpm lint`, `corepack pnpm vitest run <file>`
- Pre-push gate: `corepack pnpm check` (lint, typecheck, extension check, unit)
- Integration: `corepack pnpm vitest run tests/integration/<file>` (local Supabase only; `tests/helpers/setup.ts:21-60` strips R2/AI keys and refuses non-local URLs)
- UI journeys: `node .claude/skills/verify-etsy-studio/scripts/drive.mjs <feature>` (isolated instance on port 3099, local Supabase, R2 keys blanked → `LocalDiskStorageService`, `SUPABASE_SERVICE_ROLE_KEY` set; see `.claude/skills/verify-etsy-studio/scripts/lib.mjs:75-90`)
- PowerShell: quote route-group paths, e.g. `"src/app/(app)/catalog/catalog-client.tsx"`.

## Object key layout (all under one R2 bucket)
| Kind | Key | Built at |
| --- | --- | --- |
| Raw photo (manual ingest / add photo) | `workspaces/<ws>/products/<pid>/raw/<sortIndex>_<cleanFilename>` (can be overwritten: same index + name) | `src/services/ingest-service.ts:622-630` `rawImageKey` |
| Cloud Scene Variant | `workspaces/<ws>/products/<pid>/scenes/<variantId>.jpg` | `src/services/scene-generation-service.ts:346` |
| Drop-back Scene Variant | `workspaces/<ws>/products/<pid>/scenes/<variantId>.jpg` | `src/services/scene-prompt-service.ts:457` |
| Shop Profile slot template | `workspaces/<ws>/shop-profiles/<shopId>/slot-templates/<slot>-<rand8>.<ext>` (not under a product: never purged with a product, but counts toward quota) | `src/app/api/workspaces/[workspaceId]/shop-profiles/[shopId]/slot-template/route.ts:62` |
| Supplier (AliExpress) images | not stored: `product_images.storage_kind = 'remote_cdn'` with `remote_url` | `ingest-service.ts:114` |

## Storage seam (01, 03, 05)
| What | Where |
| --- | --- |
| `StorageService` interface (`upload`, `download`, `delete`, `getPublicUrl`) | `src/services/storage-service.ts:22-27` |
| `MemoryStorageService` (tests, `NODE_ENV=test`) | `storage-service.ts:29-67` (`delete` `:59`) |
| `LocalDiskStorageService` (dev/verify, `.scratch/local-storage/`) | `:86-131`; key → path guard `resolveLocalStoragePath` `:71-83`; `delete` `:121-125` (also removes `.contenttype` sidecar) |
| `S3StorageService` (R2) config + defaults | `:133-149` (`DEFAULT_MAX_OBJECT_BYTES` 8 MB, `DEFAULT_FREE_TIER_MAX_BYTES` 8 GB, `…_MAX_OBJECTS` 25,000, `USAGE_CACHE_TTL_MS` 5 min) |
| Whole-bucket listing (to remove from upload path) | `:191-217` `getBucketUsage` |
| Upload guard (per-object stays; bucket check moves to RPC) | `:219-258` (per-object `:224-228`, bucket `:230-238`, cache bump `:249-252`) |
| `delete` (cache reset to drop) | `:276-284` |
| Factory / singleton / test override | `createStorageService` `:297-319`, `getStorageService` `:321-326`, `setStorageServiceForTesting` `:328-330` |
| Service-role client | `src/lib/supabase/service-role.ts:5` `createServiceRoleClient` |
| Pattern to copy for a lazily-built service_role db + test override | `src/services/credit-wallet-service.ts:193-197` `getCreditSettlementDb` |
| Existing storage tests | `tests/unit/storage-service.test.ts` (bucket-guard test `:78-97` must be rewritten), `tests/unit/local-disk-storage.test.ts`, `tests/unit/storage-route.test.ts` |

## Upload call sites (03 covers all via the decorator; 03 adds pre-checks to two)
| Flow | Client | Route | Service |
| --- | --- | --- | --- |
| Harvest photo drop: first photo creates product | `src/app/(app)/harvest/harvest-client.tsx:187` | `api/workspaces/[workspaceId]/products/upload/route.ts` | `ingest-service.ts:480` `ingestManualProduct` (**product row inserted `:517` before uploads `:555-562`**, pre-check goes before `:517`) |
| Harvest: each extra photo | `harvest-client.tsx:211` | `products/[productId]/images/route.ts:42` | `ingest-service.ts:649` `addManualProductImage` (upload `:678`) |
| Studio drop-back scenes | `src/components/studio/scene-studio-pane.tsx:589-597` | `products/[productId]/scenes/batch-upload/route.ts` | `scene-prompt-service.ts:426` `uploadScrubbedScenesBatch` (upload `:458`) |
| Catalog batch scene upload modal | `src/components/studio/batch-scene-upload-modal.tsx:136-150` | same batch-upload route | same |
| Studio cloud scene generation | `scene-studio-pane.tsx:488-510` (402 handled `:502-506`); also `src/lib/cloud-auto-build.ts:135` | `products/[productId]/scenes/route.ts` | `scene-generation-service.ts:81` `generateScenesForProduct` (**`reserveCredits` `:222`**, pre-check goes before it; save `:332` `saveGeneratedVariant`, upload `:348`, rollback delete `:380`) |
| Shop Profile slot template | `src/app/(app)/shop-profiles/shop-profile-form.tsx:144-170` | `shop-profiles/[shopId]/slot-template/route.ts:64` | (route uploads directly) |

## Errors & client error handling (03, 04)
| What | Where |
| --- | --- |
| Typed errors | `src/services/errors.ts` (add `StorageQuotaExceededError`) |
| HTTP mapping (402 shape to mirror) | `src/lib/http-errors.ts:34-44` `toHttpError`; tests `tests/unit/http-errors.test.ts` |
| Client JSON reader (413 → "over 4 MB": don't reuse 413) | `src/lib/single-file-upload.ts:70-88` `readJsonOrThrow`, `:91-98` `errorMessageOf`, `:100-109` `errorFieldOf`; tests `tests/unit/single-file-upload.test.ts` |
| Harvest error display | `harvest-client.tsx:225-232` (partial failures), `:248-252` (catch → `setUploadError`) |
| Studio drop-back error display | `scene-studio-pane.tsx:604-608` (per-file `setBatchUploadError`), `:624-627` (catch) |
| Batch scene modal error | `batch-scene-upload-modal.tsx:143-146` (reads `errJson.error`), `:164-174` (row `error`) |
| Slot template error | `shop-profile-form.tsx:164-167` (catch → `setAnalyzeError`) |
| Toast with action button | `src/components/activity-toast.tsx:6-15` (`actionLabel`, `onAction`), `:103-110`, `useActivityToast` `:120` |
| Trash URL | `/catalog?status=trashed` (read in `src/app/(app)/catalog/page.tsx:26`; client `handleFilter` `catalog-client.tsx:554-560`) |

## Reset Built (02)
| What | Where |
| --- | --- |
| Service | `src/services/copywriting-service.ts:1464-1475` params/result types, `:1477` `resetBuiltRecords` (target select `:1482-1498`, drafts `:1509`, jobs `:1519`, **scene_variants delete `:1529-1536`**, prompt packs `:1539`, product update `:1549-1559`, result `:1565`) |
| Route | `src/app/api/workspaces/[workspaceId]/products/reset/route.ts:20` |
| UI | Catalog **Reset Built** `catalog-client.tsx:2006` → confirm `:747` → `executeResetBuilt` `:750` (fetch `:756`); dialog text `:2579-2581`. Studio **Reset versions** `src/components/studio/copywriter-pane.tsx:302` |
| Reference behaviour | `scene-generation-service.ts:452-481` `deleteSceneVariant` (storage delete `:471-476`, then row) ; route `products/[productId]/scenes/[variantId]/route.ts:41` |
| Tests | `tests/unit/reset-built-records.test.ts` (mock Db `:9-76`; extend to return `r2_key`s from the `scene_variants` select), `tests/integration/copywriting-service.test.ts:361` |
| Rule | CODING_STANDARDS §4: per-product built tables are wired into `resetBuiltRecords` |

## Trash (06, 08)
| What | Where |
| --- | --- |
| Column | `source_products.trashed_at timestamptz` `supabase/migrations/20261110000001_core_schema.sql:92` |
| Trash / restore toggle | `ingest-service.ts:820-838` `softDeleteProduct`; route `products/[productId]/route.ts:28-44` (`PATCH { trashed }`) |
| Re-harvest restores a trashed product | `ingest-service.ts:190-288` (a purged product no longer exists, so re-harvest creates a new one: fine) |
| List filter | `ingest-service.ts:739-760` `listSourceProducts` (`status === "trashed"` `:752-753`), per **Shop Profile** (`:749`) |
| Catalog UI | `handleToggleTrash` `catalog-client.tsx:589-668` (toast copy `:611-616`), Trash tab `:544-551`, filter `:374-381`, row buttons `:2130-2147` (desktop) / `:2430-2447` (mobile), confirm dialog `:2572-2600` (trash copy `:2582`) |
| Cascades on `source_products` delete | `product_images` `core_schema.sql:101`, `scene_variants` `:115`, `jobs` `:138`, `listing_drafts` `:157`, `scene_prompt_packs` `20261121000001_scene_prompt_packs.sql:11`; `credit_ledger.product_id` → `set null` `core_schema.sql:183` (ledger history survives) |
| Shop Profile delete trigger (don't trip it) | `20261130000005_protect_last_shop.sql` |
| Tests | `tests/integration/ingest-service.test.ts:290` (softDelete), `tests/unit/confirm-dialog.test.ts` (uses its own literals) |
| Verify journey | `.claude/skills/verify-etsy-studio/scripts/journeys/catalog-details-and-trash.mjs`, `features/catalog-details-and-trash.md` |

## Schema & SQL patterns (01)
| What | Where |
| --- | --- |
| `workspaces` table | `core_schema.sql:6` |
| Membership helper for RLS | `core_schema.sql:24` `is_workspace_member(ws uuid)` |
| RLS policy examples | `core_schema.sql:205-244` |
| service_role-only RPC pattern (`auth.role() <> 'service_role'` check, revoke/grant) | `supabase/migrations/20261125000001_usage_based_credits_and_admin_grants.sql:139-170`, `:210-214` |
| Guardrail test list (add new RPC names) | `tests/unit/sql-security-guardrails.test.ts:38-45` |
| RLS integration pattern | `tests/integration/rls-tenant-tables.test.ts` (two operators, cross-workspace read must be `[]`) |
| Integration helpers | `tests/helpers/operators.ts` (`adminClient()` service_role, `createOperator()`), `ensureWorkspace` in `src/services/workspace-service.ts` |
| Latest migration | `20261213000001_jobs_product_index.sql` (pick the next free timestamp at build time) |

## Scheduler (05, 06)
| What | Where |
| --- | --- |
| Existing scheduler | **None.** No `vercel.json`, no `pg_cron`/`pg_net` in `supabase/migrations/`, no `schedule:` in `.github/workflows/ci.yml` |
| Route timing convention | provider/ZIP routes export `runtime = "nodejs"` and `maxDuration = 300` (MEMORY.md "Function time limits") |
| New files | `vercel.json` (`crons: [{ path: "/api/cron/storage-maintenance", schedule: "0 3 * * *" }]`), `src/app/api/cron/storage-maintenance/route.ts` |
| Auth | `Authorization: Bearer ${CRON_SECRET}`; 401 when unset or mismatched. Middleware matcher excludes `/api/` (`src/middleware.ts`), so no session redirect |

## /admin (07)
| What | Where |
| --- | --- |
| Page (server, service_role) | `src/app/(app)/admin/page.tsx:15-34` |
| Service | `src/services/admin-credits-service.ts` (`AdminSummary` `:11-17`, `AdminWorkspaceRow` `:19-31`, `getAdminSummary` `:39`, `listAdminWorkspaces` `:79-182`) |
| API | `src/app/api/admin/workspaces/route.ts`, `src/app/api/admin/summary/route.ts` (both `requirePlatformAdmin`, `src/lib/admin-auth.ts:49`) |
| Client | `src/app/(app)/admin/admin-dashboard-client.tsx` (summary cards `<section>` `:200`, grid `md:grid-cols-3`; table `:253`, header `:276-286`, empty row `colSpan={7}` `:291`) |
| Tests | `tests/unit/admin-auth-and-routes.test.ts` |
| Verify journey | `.claude/skills/verify-etsy-studio/scripts/journeys/admin-credit-grant.mjs` (`export const email = ADMIN_EMAIL`) |

## Ticket → files
| Ticket | Files touched |
| --- | --- |
| 01 | new `supabase/migrations/<ts>_workspace_storage_usage.sql`, `src/lib/database.types.ts` (regen), `tests/unit/sql-security-guardrails.test.ts`, new `tests/integration/workspace-storage-usage.test.ts` |
| 02 | new `src/services/storage-delete.ts`, `src/services/copywriting-service.ts`, `src/services/scene-generation-service.ts` (`deleteSceneVariant`), `src/app/(app)/catalog/catalog-client.tsx` (reset dialog copy), new `tests/unit/storage-delete.test.ts`, `tests/unit/reset-built-records.test.ts` |
| 03 | `src/services/storage-service.ts`, new `src/services/storage-quota-service.ts`, `src/services/errors.ts`, `src/lib/http-errors.ts`, `src/services/ingest-service.ts`, `src/services/scene-generation-service.ts`, new `tests/unit/storage-quota.test.ts`, `tests/unit/storage-service.test.ts`, `tests/unit/http-errors.test.ts`, new `tests/integration/storage-quota.test.ts` |
| 04 | `src/lib/single-file-upload.ts`, new `src/components/storage-full-notice.tsx`, `harvest-client.tsx`, `scene-studio-pane.tsx`, `batch-scene-upload-modal.tsx`, `shop-profile-form.tsx`, `tests/unit/single-file-upload.test.ts`, new `tests/unit/storage-full-notice.test.ts`, new verify journey `storage-full.mjs` + feature doc |
| 05 | `storage-service.ts` (`list(prefix)`), `storage-quota-service.ts` (`reconcileStorageUsage`), new `vercel.json`, new `src/app/api/cron/storage-maintenance/route.ts`, new `src/lib/cron-auth.ts`, new `tests/unit/storage-reconcile.test.ts`, new `tests/unit/cron-route.test.ts` |
| 06 | new `src/lib/trash-retention.ts`, new `src/services/trash-purge-service.ts`, cron route, `catalog-client.tsx` (copy), new `tests/unit/trash-purge.test.ts`, new `tests/integration/trash-purge.test.ts`, verify feature doc note |
| 07 | `admin-credits-service.ts`, `admin-dashboard-client.tsx`, `tests/unit/admin-auth-and-routes.test.ts` or new `tests/integration/admin-storage.test.ts`, verify journey `admin-credit-grant.mjs` (extra fact) |
| 08 | `products/[productId]/route.ts` (`DELETE`), `trash-purge-service.ts` (`deleteTrashedProductForever`), `catalog-client.tsx`, tests, verify journey |
