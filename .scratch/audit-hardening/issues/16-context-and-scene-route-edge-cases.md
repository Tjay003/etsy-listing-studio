# 16: Context and scene-route edge cases

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 05 (migration order)
**Status:** `ready-for-agent`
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
