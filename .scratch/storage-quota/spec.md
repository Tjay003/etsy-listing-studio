# Spec: Storage Quota, Scene Cleanup and Trash Auto-Empty

**Slug:** `storage-quota`
**Status:** Spec + tickets written (2026-12-14); build pending
**Source:** [Improvement Proposals](../improvement-proposals/proposals.md) entry **P22** ("Storage only grows, and one workspace can block uploads for everyone"), grilled by the owner on 2026-12-14. The decisions below are final.
**Builders read:** `AGENTS.md`, this spec, [`context-map.md`](./context-map.md), their ticket. Nothing else needs re-exploring.
**Related ADRs:** [0001 Supabase + R2](../../docs/adr/0001-supabase-for-multi-tenant-auth-db-storage.md), [0004 credit wallet](../../docs/adr/0004-usage-based-credit-wallet-and-admin-grants.md) (same service_role-only RPC pattern)
**Line numbers** are at commit `0dd53be`.

---

## Problem

Storage in R2 only grows, and the one limit there is applies to all Workspaces together.

- **Reset Built leaves the files behind.** `resetBuiltRecords` deletes `scene_variants` rows but never their objects (`src/services/copywriting-service.ts:1529-1536`). `deleteSceneVariant` does delete the object (`src/services/scene-generation-service.ts:471-476`). Every reset leaves its Scene Variant images in the bucket. Nothing points at them any more, so nobody can ever delete them.
- **Trash never empties.** A product moved to Trash only gets `source_products.trashed_at` set (`src/services/ingest-service.ts:820-838`). Its raw photos and Scene Variants stay in R2 forever. There is no permanent delete anywhere in the app.
- **One Workspace can block uploads for everyone.** The upload guard adds up every object in the bucket, across all tenants, and refuses the upload when the total passes 8 GB or 25,000 objects (`src/services/storage-service.ts:191-237`). One heavy Operator fills the bucket and every other Operator gets the block too. The guard throws a plain `Error`, so `toHttpError` turns it into a generic `500 Internal server error` (`src/lib/http-errors.ts:72-73`). The Operator never sees why.
- **The guard is expensive.** It lists the whole bucket every 5 minutes on each server instance (`USAGE_CACHE_TTL_MS`, `storage-service.ts:149`), and again after every delete (`:283`). Each list returns at most 1,000 keys, so a full bucket costs about 25 list calls (R2 Class A operations) per refresh per instance.
- **The Platform Admin can't see who uses the storage.** `/admin` shows credits and spend per Workspace, but no storage.

## Solution

1. **Reset Built deletes Scene Variant images.** When Reset Built removes `scene_variants` rows, it also deletes their objects, the same way `deleteSceneVariant` does. Every delete goes through one shared scoped deleter. The deleter only touches keys under `workspaces/<workspaceId>/products/<productId>/`.
2. **Trash empties itself after 30 days.** Once a day a scheduled job permanently deletes products that have been in Trash for 30 days or more: first every object under the product's prefix, then the `source_products` row. Removing the row cascades to `product_images`, `scene_variants`, `jobs`, `listing_drafts` and `scene_prompt_packs`. The Trash copy in Catalog changes from "restore it anytime" to "within 30 days". An optional ticket adds a manual **Delete forever** button in Trash.
3. **Each Workspace gets a 2 GB storage quota.** The quota replaces the bucket-wide total as the upload gate. Usage lives in a per-Workspace byte counter in Postgres. The counter goes up on upload and down on delete, and the daily job corrects any drift. The bucket-wide ceiling (8 GB / 25,000 objects) stays as a second check. It is now the sum of the counters, so the upload path never lists the bucket.
4. **Full Workspaces get a clear message.** An upload that would pass 2 GB is refused with `Storage full: 2.0 of 2 GB used. Empty Trash or delete old products` and a **Go to Trash** button that opens `/catalog?status=trashed`.
5. **`/admin` shows storage per Workspace** (Platform Admin only), plus the bucket total against its ceiling.

**Out of scope:** paid storage tiers or a per-Workspace quota override, deleting objects when a whole Shop Profile or Workspace is deleted (see Open questions), presigned direct-to-R2 uploads, compressing existing images, and a "days left" badge on Trash rows.

## User Stories

1. As an Operator, when I click **Reset Built**, the Scene Variant images it removes are gone from storage too, so they no longer count against my quota.
2. As an Operator, I can restore a product from Trash for 30 days. After that it is deleted for good, with its photos, and I'm told this when I trash it.
3. As an Operator, when my Workspace hits 2 GB, the upload I tried tells me exactly that, shows how much I've used, and gives me one click to Trash.
4. As an Operator, another seller filling their storage never blocks my uploads.
5. As an Operator, when my Workspace is full, a cloud scene generation is refused **before** the paid AI call, so I'm never charged credits for images that can't be saved.
6. As a Platform Admin, I can see in `/admin` how much storage each Workspace uses and how full the bucket is.
7. As the owner, every permanent delete is logged with Workspace, product, key count and bytes. A dry-run switch shows what would be deleted without deleting it.
8. (Optional) As an Operator, I can **Delete forever** a product in Trash right away instead of waiting 30 days.

## Implementation Decisions

1. **Usage is a counter, not a cached listing.** New table `workspace_storage_usage (workspace_id pk → workspaces on delete cascade, bytes_used bigint ≥ 0, object_count int ≥ 0, reconciled_at timestamptz, updated_at timestamptz)`. Why not a per-prefix listing cached per Workspace:
   - Vercel runs many instances, and each would keep its own stale cache. A Postgres row is shared and current, so the 2 GB gate holds across instances.
   - The bucket ceiling becomes `sum(bytes_used)`, one query, with no bucket listing on the upload path.
   - `/admin` reads one small table instead of listing the whole bucket on every view.
   - The cost is one RPC per upload or delete (Supabase, $0) and one whole-bucket listing **per day** (reconcile), instead of one every 5 minutes per instance.
2. **The gate is atomic.** RPC `try_add_workspace_storage(p_workspace_id, p_bytes, p_objects, p_quota_bytes, p_bucket_max_bytes, p_bucket_max_objects)` upserts the Workspace row and locks it, checks the Workspace quota and the bucket totals, and adds the bytes only if both checks pass. It returns `allowed`, `reason` (`workspace_quota` | `bucket_ceiling` | null), `workspace_bytes` and `bucket_bytes`. A second RPC, `subtract_workspace_storage(p_workspace_id, p_bytes, p_objects)`, clamps at 0. Both are `security definer`, `set search_path = public`, check `auth.role() = 'service_role'`, are revoked from `public, anon, authenticated` and granted to `service_role` only (CODING_STANDARDS §3; same pattern as `admin_adjust_credits`). RLS is on; the only policy is `select` for `is_workspace_member(workspace_id)`. There are no write policies, so an Operator can never reset their own counter.
3. **One migration, first, alone.** Ticket 01 is the only schema change. It is purely additive. It never runs alongside other schema work (including any migration from the parallel `listing-export` effort). It goes to production with `npx supabase db push` **before** code that reads it (tickets 03, 05, 07) is deployed. Pick the next free migration timestamp at build time.
4. **The quota lives at the storage seam.** A `QuotaGuardedStorageService` decorator wraps the real `StorageService` in `createStorageService()` (S3 and LocalDisk; never the test `MemoryStorageService` unless a test injects it):
   - `upload` reads the Workspace id from the key, which must match `workspaces/<uuid>/…`, or the upload is refused. It calls `try_add_workspace_storage`, then the inner upload, and calls `subtract_workspace_storage` if the inner upload fails.
   - `delete` gets the object's size from a new `stat(key)`, deletes the object, then subtracts.
   - All five upload sites (manual ingest, add photo, Scene drop-back, cloud scene save, slot template) are covered with no per-site code.
   - Counter RPCs use a service_role client from `getStorageUsageDb()`, which follows the `getCreditSettlementDb()` pattern and has a test override. Callers have already checked Workspace membership through `getApiAuthContext` before building the key.
5. **Quota numbers.** `WORKSPACE_STORAGE_QUOTA_BYTES` defaults to `2 * 1024³`. "GB" in the UI means 1024³ bytes, the same convention as the existing 8 GB constant. The bucket ceiling keeps `R2_FREE_TIER_MAX_BYTES` / `R2_FREE_TIER_MAX_OBJECTS` (defaults 8 GB / 25,000). The 8 MB per-object check stays in `S3StorageService`. The whole-bucket `ListObjectsV2` in `getBucketUsage` is removed from the upload path.
6. **One error contract for "full".** New typed `StorageQuotaExceededError` in `src/services/errors.ts`, carrying `usedBytes`, `quotaBytes` and `reason`. `toHttpError` maps it to **507** `{ error: "Storage full: 2.0 of 2 GB used. Empty Trash or delete old products", code: "STORAGE_FULL", trashUrl: "/catalog?status=trashed" }`, mirroring the 402 `INSUFFICIENT_CREDITS` shape. It is not 413, because the client already maps 413 to "file over 4 MB" (`src/lib/single-file-upload.ts:77`). When the bucket ceiling is the reason, the message is `Storage is temporarily full for all workspaces. Please try again later.` with no Trash link, because emptying one Workspace's Trash would not fix it.
7. **Check before side effects.** `ingestManualProduct` checks the quota before it inserts the `source_products` row, so a full Workspace never gets an empty product. `generateScenesForProduct` checks before `reserveCredits` (`scene-generation-service.ts:222`), so a full Workspace is never charged for a paid AI call. Both use a read-only `assertWorkspaceHasRoom(workspaceId, bytesEstimate)`. The real enforcement is still the atomic RPC at upload time.
8. **Deletes are scoped, logged and dry-runnable.** New `src/services/storage-delete.ts` holds every permanent delete:
   - `deleteProductObjects(storage, { workspaceId, productId, keys?, dryRun })`:
     - Both ids must be UUIDs.
     - The prefix is exactly `workspaces/<ws>/products/<pid>/`, with the trailing slash, so `p-1` never matches `p-10`.
     - Any key outside the prefix, or containing `..` or `\`, is skipped and logged, never deleted.
     - Without `keys`, it lists the prefix and re-checks every listed key.
     - It refuses any prefix shallower than a product. No code path deletes a whole Workspace prefix.
   - Each call prints one log line, `[storage-delete] ws=<id> product=<id> keys=<n> bytes=<b> skipped=<m> dryRun=<bool> reason=<reset|trash-purge|delete-forever|variant>`.
   - Dry run is on when `STORAGE_DELETE_DRY_RUN=true` or `dryRun: true` is passed. It logs and returns what it would delete without calling `storage.delete`.
9. **Reset order: rows first, then objects.** `resetBuiltRecords` reads the `r2_key`s of the Scene Variants it will remove, deletes the rows as it does today, then deletes the objects. A failed object delete leaves an orphan, which costs storage until reconcile counts it. The other order could leave rows pointing at missing images. `deleteSceneVariant` moves to the scoped deleter too, so its key is prefix-checked.
10. **Purge order: objects first, then the row.** For each expired Trash product, the job deletes every object under the product prefix, by listing, so old orphans go too. Then it deletes the row with the condition repeated (`id`, `workspace_id`, `trashed_at < cutoff`), so a product restored mid-run keeps its row. If the row delete fails, the next run tries again; the objects are already gone. **Known gap:** a Restore that lands in the seconds between the object delete and the row delete leaves a restored product with no photos. At a daily 03:00 UTC run this is accepted.
11. **Scheduler: a Vercel Cron Job.** The repo has no scheduler today: no `vercel.json`, no `pg_cron` or `pg_net` in `supabase/migrations/`, no `schedule:` in `.github/workflows/ci.yml`. Options:
   - **Vercel Cron (chosen).** It is free and can run once a day on every plan. It is configured in the repo (`vercel.json`). It calls a Next.js route that already has the R2 client and the service_role key. It is secured with `CRON_SECRET`; Vercel sends `Authorization: Bearer <CRON_SECRET>`.
   - `pg_cron` (rejected). It can delete rows but can't sign S3 requests to delete R2 objects. It would need `pg_net` calling back into the app anyway.
   - GitHub Actions `schedule` (rejected). It would put a production secret in GitHub and adds a second deploy surface.
   - The route is `GET /api/cron/storage-maintenance` (`runtime = "nodejs"`, `maxDuration = 300`), scheduled `0 3 * * *` (daily, 03:00 UTC). Each run does two things: purge expired Trash (at most 100 products per run; the rest go next day), then reconcile the counters.
   - `?dryRun=1` returns what the run would purge and the reconcile diff, and changes nothing.
   - Vercel's docs now also describe a newer `schedules` key in `vercel.json` ("migrate from cron jobs"). The builder uses `crons` unless the Vercel project already rejects it; see Open questions.
12. **Reconcile fixes drift.** Drift comes from overwritten keys (raw photos reuse `<sortIndex>_<filename>`, `ingest-service.ts:629`), failed best-effort deletes, cascades from deleted Shop Profiles, and objects that existed before the counter. Reconcile lists the bucket once, sums bytes and objects per `workspaces/<id>/` prefix, and upserts absolute values with `reconciled_at = now()`. Keys outside `workspaces/<uuid>/` are logged as `unattributed`. Concurrent uploads during the listing can leave a small drift; the next run fixes it. **The first reconcile must run right after the deploy that turns the guard on** (invoke the cron route once by hand). Until it runs, every counter is 0 and the gate allows everything.
13. **Trash copy.** "You can restore it anytime from the Trash tab" becomes "You can restore it from the Trash tab for 30 days." (toast `catalog-client.tsx:614`, dialog `:2582`). The retention lives in one constant, `TRASH_RETENTION_DAYS = 30`, in `src/lib/trash-retention.ts`.
14. **Glossary.** Use the existing terms: Workspace, Operator, Platform Admin, Source Product, Scene Variant, Shop Profile. "Trash" and "storage quota" are not in `GLOSSARY.md` yet. Proposing them is left to the owner (see Open questions); tickets don't edit the glossary.

## Testing Seams

| Seam | Where | Used by tickets |
| --- | --- | --- |
| `MemoryStorageService` + `setStorageServiceForTesting` | `src/services/storage-service.ts:29-67`, `:328`; tickets add `stat(key)` and `list(prefix)` to it | 02, 03, 05, 06, 08 |
| In-memory usage store (new `MemoryStorageUsageStore`) injected into `QuotaGuardedStorageService` | new `src/services/storage-quota-service.ts` | 03, 05 |
| `S3StorageService` with a fake `s3Client` (`send` stub) | `tests/unit/storage-service.test.ts:55-97` | 03, 05 |
| Service functions with a mocked `Db` | `tests/unit/reset-built-records.test.ts:9-76` | 02, 06 |
| Integration against **local** Supabase only (`corepack pnpm db:start`, `corepack pnpm db:migrate:local`; `tests/helpers/setup.ts` refuses non-local URLs and strips R2 keys) | `tests/integration/*.test.ts`, `tests/helpers/operators.ts` (`createOperator`, `adminClient`) | 01, 03, 06, 07 |
| SQL guardrail scan | `tests/unit/sql-security-guardrails.test.ts:38-45` (add both new RPCs) | 01 |
| Route handlers called directly with a `Request` | `tests/unit/storage-route.test.ts`, `tests/unit/admin-auth-and-routes.test.ts` | 03, 05, 07, 08 |
| Error mapping | `tests/unit/http-errors.test.ts`, `tests/unit/single-file-upload.test.ts` | 03, 04 |
| Verify skill journeys (UI) | `.claude/skills/verify-etsy-studio/` (`drive.mjs <feature>`, isolated instance on local Supabase with LocalDisk storage) | 04, 06, 07, 08 |

**Rules for every deleting ticket (02, 06, 08):** a test proves that keys from another Workspace, another product, a look-alike product id (`p-1` vs `p-10`), a `..` path and a non-UUID id are never passed to `storage.delete`. A test proves that dry run deletes nothing and still logs the `[storage-delete]` line. Red first.

Tests never read `.env.local` and never reach hosted R2 or hosted Supabase.

## Ticket list

| # | Ticket | Blocked by | Effort |
| --- | --- | --- | --- |
| 01 | Workspace storage usage table and counter RPCs (migration) | — | Medium |
| 02 | Reset Built deletes the Scene Variant images it removes | — | Medium |
| 03 | Gate uploads on a 2 GB per-Workspace storage quota | 01 | High |
| 04 | "Storage full" message with a Go to Trash button in every upload flow | 03 | Medium |
| 05 | Daily storage maintenance job: reconcile usage counters | 03 | Medium |
| 06 | Empty Trash automatically after 30 days | 02, 05 | Medium |
| 07 | Show storage used per Workspace in /admin | 01 | Low |
| 08 | (Optional) Delete forever from Trash | 06 | Low |

**Frontier at start:** 01 and 02 (02 touches no schema, so it may run next to 01). After 01: 03 and 07. Batch 1 to 3 at a time. Never run 01 next to any other migration.

**Deploy order to production:**
1. `npx supabase db push` (01).
2. Set `CRON_SECRET` (and optionally `WORKSPACE_STORAGE_QUOTA_BYTES`) in Vercel.
3. Deploy 03 + 05 together, then invoke `/api/cron/storage-maintenance` once by hand so the counters are filled.
4. Deploy 04, 06 and 07.

## Done when

- `corepack pnpm check` passes, and the new integration tests pass against local Supabase.
- Reset Built on a product with 3 Scene Variants removes 3 objects. The `[storage-delete]` line shows `keys=3`.
- A Workspace at its quota gets a 507 `STORAGE_FULL` from every upload route, and the UI shows the message and the Go to Trash button. Another Workspace can still upload.
- The bucket is not listed during uploads (unit test: the fake `s3Client` gets no `ListObjectsV2Command` on upload).
- A product trashed 31 days ago is gone after one cron run, row and objects. A product trashed 29 days ago is untouched.
- `/admin` shows a Storage column and a bucket card.

## Open questions (not resolvable from code)

1. **Vercel `crons` vs `schedules`.** Vercel's docs describe migrating `crons` to a `schedules` key. The plan of the `jemuzus-projects` team is unconfirmed (MEMORY.md). The builder of 05 should check that the deploy accepts `crons`, and switch to `schedules` if Vercel asks.
2. **Deleting a Shop Profile or Workspace cascades away `source_products` rows but leaves their objects.** Reconcile keeps the quota honest, but nothing deletes those objects. Should a later ticket purge them?
3. **Trash is per Shop Profile.** `/catalog?status=trashed` lists only the active Shop Profile's Trash (`ingest-service.ts:745-756`). A full Workspace with several Shop Profiles may need to switch shop to find what to empty. Is that acceptable, or should the Storage-full notice say so?
4. **The parallel `listing-export` effort** may store export ZIPs in R2. If it does, they count toward the quota under `workspaces/<id>/`, and if they sit under a product prefix the Trash purge deletes them. Coordinate the key layout.
5. **Glossary.** Add "Trash" and "Storage Quota" to `GLOSSARY.md`?

## Resolved (2026-12-14)

1. **crons vs schedules:** the builder of ticket 05 checks what the deploy accepts, as written.
2. **Objects left by deleted Shop Profiles or Workspaces:** parked for a later ticket. The daily reconcile keeps the quota honest meanwhile.
3. **Trash per Shop Profile:** acceptable for now. "Go to Trash" opens the active shop's Trash.
4. **listing-export does not store ZIPs.** They are built in the browser and downloaded (`.scratch/listing-export/spec.md`), so nothing new lands in R2. Only Scene Variant images and product images count toward the quota.
5. **Glossary:** "Trash" and "Storage Quota" were added to `GLOSSARY.md`.
