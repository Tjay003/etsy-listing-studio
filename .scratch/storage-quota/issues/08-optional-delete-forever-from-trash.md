# 08: (Optional) Delete forever from Trash

**Parent Spec:** [Storage Quota](../spec.md) (P22; user story 8)
**Blocked by:** 06
**Status:** `ready-for-agent`
**Labels:** `ui`, `storage`, `irreversible-delete`, `optional`
**Estimated Effort:** Low (1–2 h)

> Optional. The owner asked for it only if it falls out naturally. It does: 06's `purgeProductForever` already does the work. Skip this ticket if time is short; nothing else depends on it.

## Problem
A full Workspace (04) has to wait up to 30 days for Trash to empty itself. Operators have no way to free space at once except Reset Built, which only removes Scene Variants.

## What to do
1. Route `DELETE /api/workspaces/[workspaceId]/products/[productId]` in `src/app/api/workspaces/[workspaceId]/products/[productId]/route.ts`:
   - `getApiAuthContext(request, workspaceId)` (membership check).
   - Then confirm the product exists in that Workspace **and** `trashed_at is not null`, using the Operator's RLS client. Otherwise:
     - missing → `NotFoundError` (404);
     - not trashed → `ConflictError("Move the product to Trash before deleting it forever")` (409).
   - Then `purgeProductForever(createServiceRoleClient(), getStorageService(), { workspaceId, productId, cutoffIso: null, reason: "delete-forever" })`. The service-role delete keeps the `.not("trashed_at", "is", null)` guard from 06.
   - Returns `{ ok: true, objectsDeleted, bytesDeleted }`.
   - The service_role client is used only after the membership and Trash checks (CODING_STANDARDS §1).
2. Catalog (`src/app/(app)/catalog/catalog-client.tsx`), only for trashed rows:
   - Next to `Restore` (desktop `:2130-2147`, mobile `:2430-2447`), add an icon button named `Delete forever`.
   - It opens the existing `ConfirmDialog` with a new `kind: "delete-forever"`. Title `Delete forever?`. Body `Permanently delete "<title>" and all its photos and scenes? This can't be undone.` Confirm label `Delete forever`, `tone="danger"`.
   - On success, remove the row from `products` and show the toast `Deleted <itemNumber> forever`. On error, show the server message.
   - Use existing tokens only.

## Files
- `src/app/api/workspaces/[workspaceId]/products/[productId]/route.ts`
- `src/services/trash-purge-service.ts` (only if a small export or tweak is needed)
- `src/app/(app)/catalog/catalog-client.tsx`
- new `tests/integration/delete-forever-route.test.ts`
- `.claude/skills/verify-etsy-studio/scripts/journeys/catalog-details-and-trash.mjs` (optional extra step) or a new journey `catalog-delete-forever.mjs`

## Test first (red first)
Integration (**local Supabase**, injected `MemoryStorageService`, route called directly with a `Request` carrying the Operator's session as the other route tests do):
- Operator A deletes trashed product P1 → 200. The row is gone, and the objects under `workspaces/A/products/P1/` are gone. The objects of A/P2 and of a look-alike id survive.
- Operator A deletes a **not trashed** product → 409, and nothing is deleted.
- Operator B deletes A's trashed product → 404 (or 403), and nothing is deleted, rows or objects.
- `STORAGE_DELETE_DRY_RUN=true` → objects remain and the `[storage-delete] … dryRun=true reason=delete-forever` line is logged.

## Acceptance Criteria
- In the Trash tab, each row has `Restore` and `Delete forever`. Live rows never show `Delete forever`.
- Confirming removes the product and its objects. The row disappears and the Workspace's storage usage drops (03's guard subtracts on delete).
- The API refuses non-trashed products and other Workspaces' products.

## Verify (UI)
New journey `catalog-delete-forever` (needs a product; run `harvest-photo-drop` first):
- Trash the product (as `catalog-details-and-trash` does), open `Trash (N)`, and click the row's `Delete forever`.
- `getByRole("dialog", { name: "Delete forever?" })` → confirm.
- Poll the DB: the `source_products` row is gone. `fact("deleted forever", true)`. The product folder under `.scratch/local-storage/workspaces/<ws>/products/<pid>/` no longer exists.
- This journey changes data on purpose; note that in its feature file.

## Comments

**2026-12-14, builder (branch `feat/sq06-08-trash-purge`).** Built as written. Two answers the ticket left open: with `STORAGE_DELETE_DRY_RUN=true` the route returns 409 "Nothing was deleted", so the UI never claims a delete that didn't happen; if a photo can't be deleted it returns 502 and the product stays in Trash. Journey: `catalog-delete-forever`.
