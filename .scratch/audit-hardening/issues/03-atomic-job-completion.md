# 03: Make job completion atomic

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 02 (migration order)
**Status:** `ready-for-agent`
**Audit ref:** M1, M13
**Estimated Effort:** Low

## Problem
- `completeJob` checks `status === 'processing'`, then later updates the job without that condition. A worker retry (e.g. network timeout after a successful save) can complete the same job twice and create two Listing Drafts.
- The next draft `version` is computed read-then-insert, so two concurrent completes collide on `unique(product_id, version)` and one fails with a raw DB error.
- The scene-prompt complete route stores any `referenceImageId` / `flowReferenceImageId` the worker sends without checking it belongs to that product.

## What to do
1. Claim the completion first: update the job `where id = $1 and status = 'processing'` and check the row count. 0 rows and job already `completed` → return the existing draft (idempotent 200); otherwise 409.
2. Allocate the draft version inside an RPC (lock the product row, `coalesce(max(version),0)+1`), or retry once on unique violation.
3. In `jobs/[jobId]/complete/route.ts`, drop any reference image id that is not one of the product's `product_images` ids and fall back to the product's `reference_image_id`.

## Files
- `src/services/copywriting-service.ts`
- `src/app/api/workspaces/[workspaceId]/jobs/[jobId]/complete/route.ts`
- `supabase/migrations/<new>_draft_version_rpc.sql` (if the RPC option is chosen)

## Test first
- Integration: call complete twice in parallel for one job → exactly one draft; both calls return 200.
- Unit: complete a scene-prompt job with a foreign image id → stored id is the product's reference image.

## Acceptance Criteria
- Completing a job is idempotent and never creates duplicate drafts.
- Scene prompt packs only reference images of their own Source Product.
