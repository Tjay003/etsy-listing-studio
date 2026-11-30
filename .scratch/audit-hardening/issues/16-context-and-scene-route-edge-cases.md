# 16: Context and scene-route edge cases

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 05 (migration order)
**Status:** `resolved`
**Audit ref:** M12
**Estimated Effort:** Low

## Problem
Small correctness gaps found in the audit:
1. **Bearer requests ignore the active Shop Profile.** `getApiAuthContext` returns `shopProfiles[0]` for Bearer tokens (extension, worker), while cookie requests honour `ACTIVE_SHOP_COOKIE`. Extension ingests can land in the wrong shop.
2. **Deleting the last Shop Profile breaks the workspace.** RLS allows it; afterwards `getActiveContext` falls back to `ensure_workspace`, which returns the existing workspace without creating a shop, so `activeShopId` is `""` and ingests fail.
3. **`count` can be `NaN`** in `POST .../scenes`: `Number("abc")` passes through `Math.min/Math.max` as `NaN`.
4. **Paid scenes can be lost.** `generateScenesForProduct` settles credits before uploading to storage; if an upload or insert fails, the Operator paid for nothing.
5. **`provider` is unvalidated** in the scenes route; `creditsDeducted` is recomputed from the requested provider instead of the ledger.

## What to do
1. Accept an `X-Shop-Profile-Id` header on Bearer requests (validated against the workspace's shops); the extension sends its selected shop.
2. Block deleting the last Shop Profile (service check + DB trigger), and make `ensure_workspace` create a default shop if none exists.
3. Parse `count` with `Number.isInteger` and clamp, default 1.
4. Upload and insert variants first, then settle for the number actually saved.
5. Validate `provider` against `ImageProviderId`; return the settled credits from the RPC result.

## Files
- `src/lib/api-auth.ts`, `src/services/workspace-service.ts`, `src/services/shop-profile-service.ts`
- `src/app/api/workspaces/[workspaceId]/products/[productId]/scenes/route.ts`, `src/services/scene-generation-service.ts`
- `extension/background.js`
- `supabase/migrations/<new>_protect_last_shop.sql`

## Acceptance Criteria
- Each item has a unit or integration test, and the five behaviours above are fixed.

## Comments
- Bearer requests: `X-Shop-Profile-Id` picks the active shop; a shop that isn't in the workspace gets 403. The extension sends it on ingest and job calls (`studioHeaders`). Test: `tests/integration/api-auth-shop-header.test.ts`.
- Migration `20261130000005_protect_last_shop.sql`: the `protect_last_shop_profile` trigger blocks deleting a workspace's last shop (workspace deletes still cascade) and `ensure_workspace` recreates a default shop when there is none. New `deleteShopProfile` service returns ConflictError for the last shop (no UI calls it yet). Tests are in `workspace-and-shops.test.ts` and the SQL guardrails.
- Scenes: count that isn't an integer -> 1; unknown provider -> ValidationError (422) before any reservation; each variant is saved on its own (a failed upload/insert skips it and cleans up its object), the reservation is settled for the number saved, and nothing is charged if none were saved. `generateScenesForProduct` now returns `{ variants, creditsDeducted }` with `creditsDeducted` from the settle RPC (0 if settlement failed). Tests are in `scene-generation-service.test.ts`.

## Review fixes (tickets 07–20)

- A stale `X-Shop-Profile-Id` (deleted, unknown or from another workspace) now falls back to the workspace's first shop instead of returning 403. A shop outside the caller's workspace is still never selected.
- The scene provider check uses `Object.hasOwn(PROVIDER_UNIT_COSTS, provider)`, so names inherited from the prototype such as `toString` are refused.
- Removed the unused `deleteShopProfile` and its test. The `protect_last_shop_profile` trigger, and its test, stay.
