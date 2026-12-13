# 02: Reset Built deletes the Scene Variant images it removes

**Parent Spec:** [Storage Quota](../spec.md) (P22; decisions 8, 9)
**Blocked by:** none (no schema; may run next to 01)
**Status:** `ready-for-agent`
**Labels:** `storage`, `bug`, `irreversible-delete`
**Estimated Effort:** Medium (2–3 h)

## Problem
`resetBuiltRecords` deletes the `scene_variants` rows of the target products (`src/services/copywriting-service.ts:1529-1536`) but never their R2 objects. After a reset, nothing references those images, so they stay in storage forever. `deleteSceneVariant` does delete its object (`src/services/scene-generation-service.ts:471-476`), but it never checks that `r2_key` belongs to the Workspace and product it was called with.

Both buttons call the same route: Catalog **Reset Built** (`src/app/(app)/catalog/catalog-client.tsx:750-756`) and Studio **Reset versions** (`src/components/studio/copywriter-pane.tsx:302`) → `POST /api/workspaces/[workspaceId]/products/reset`.

## What to do
1. New `src/services/storage-delete.ts`, the one place that permanently deletes objects:
   - `productPrefix(workspaceId, productId)` returns `workspaces/<ws>/products/<pid>/`. It throws a `ValidationError` unless both ids are UUIDs.
   - `isKeyInProductPrefix(key, workspaceId, productId)`: `key.startsWith(prefix)`, no `..` segment, no `\`, and something after the prefix.
   - `deleteProductObjects(storage, { workspaceId, productId, keys, reason, dryRun? })`:
     - Splits `keys` into in-prefix and skipped.
     - Calls `storage.delete` for each in-prefix key unless dry run. Dry run is on when `dryRun === true` or `process.env.STORAGE_DELETE_DRY_RUN === "true"`.
     - A single failed delete is caught, counted and logged. It never throws out of the deleter.
     - Prints **one** line: `[storage-delete] ws=<ws> product=<pid> keys=<deleted> skipped=<n> failed=<n> dryRun=<bool> reason=<reason>`. Each skipped key is logged with `console.warn`.
     - Returns `{ deleted, skipped, failed, dryRun }`.
   - Leave a `TODO(05)` where the no-`keys` "list the prefix" mode will be added. Ticket 05 adds `list(prefix)` to the storage seam.
2. `resetBuiltRecords`:
   - Before deleting `scene_variants` rows, select `id, product_id, r2_key` for `workspace_id = ws` and `product_id in targetIds`.
   - Delete the rows exactly as today.
   - Then, per product, call `deleteProductObjects(getStorageService(), { workspaceId, productId, keys, reason: "reset" })`.
   - Rows go first and objects second (spec decision 9).
   - Add `deletedSceneObjects: number` to `ResetBuiltRecordsResult` (`:1469-1475`). The route already spreads the result into the JSON (`products/reset/route.ts:25`).
3. `deleteSceneVariant`: replace the bare `storage.delete(variant.r2_key)` (`:471-476`) with `deleteProductObjects(…, { keys: [variant.r2_key], reason: "variant" })`. Keep its order (object, then row) and its NotFound behaviour.
4. Catalog reset dialog copy (`catalog-client.tsx:2579-2581`): change "Scraped products and supplier photos will be preserved." to "Scene images are deleted permanently. Scraped products and supplier photos are kept." No new colors (`ui-color-guard`).

## Files
- new `src/services/storage-delete.ts`
- `src/services/copywriting-service.ts`
- `src/services/scene-generation-service.ts`
- `src/app/(app)/catalog/catalog-client.tsx` (copy only)
- new `tests/unit/storage-delete.test.ts`
- `tests/unit/reset-built-records.test.ts`

## Test first (red first)
Unit `tests/unit/storage-delete.test.ts`, using `MemoryStorageService` with a spy on `delete`:
- Workspace A / product P1 with keys in P1, in P10 (look-alike: `…/products/<P1>0/…` or a different uuid with the same start), in Workspace B, `workspaces/A/products/P1/../P2/x.jpg`, and a key with `\`. Only the P1 keys reach `delete`. The rest are counted as `skipped`.
- A non-UUID `workspaceId` or `productId` (`""`, `"ws-1"`, `"../x"`) throws before any `delete`.
- Dry run, both by option and by `STORAGE_DELETE_DRY_RUN=true`: `delete` is never called, the result has `dryRun: true`, and `console.log` gets the `[storage-delete] … dryRun=true` line.
- One rejecting `delete` doesn't stop the others. `failed=1` appears in the log line.

Unit `tests/unit/reset-built-records.test.ts`: extend the mock Db so the `scene_variants` select returns rows with `r2_key`s for two products, plus one bad key from another Workspace. Assert that:
- `storage.delete` gets exactly the in-prefix keys;
- the bad key is skipped;
- `deletedSceneObjects` matches;
- the row deletes still carry `workspace_id` and `product_id in` filters (keep the existing assertions).

Integration (optional, local Supabase): extend `tests/integration/copywriting-service.test.ts:361` to upload two scene objects into an injected `MemoryStorageService`, reset, and expect both gone.

## Acceptance Criteria
- Reset Built on a product with 3 Scene Variants removes their 3 objects. The server log shows one `[storage-delete] … keys=3 … reason=reset` line.
- No key outside `workspaces/<ws>/products/<pid>/` is ever passed to `storage.delete` (proven by the tests above).
- With `STORAGE_DELETE_DRY_RUN=true`, Reset Built still clears the rows but deletes no objects, and logs `dryRun=true`.
- `corepack pnpm check` passes.

## Verify (UI)
The existing journey `studio-approve-export` creates scenes. After it runs, click **Reset Built** for that product in Catalog. Check that the `scene_variants` rows are gone, and that the product's `scenes/` folder under `.scratch/local-storage/workspaces/<ws>/products/<pid>/` is empty. The confirm dialog shows the new copy. A new journey is not required.

## Comments
