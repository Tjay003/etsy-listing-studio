# 03: Make job completion atomic

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 02 (migration order)
**Status:** `resolved`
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

## Comments
- Copywriting: new RPC `complete_copywriting_job(p_job_id, p_draft)` (`supabase/migrations/20261130000002_complete_copywriting_job.sql`) locks the job and Source Product rows, allocates `coalesce(max(version),0)+1`, inserts the Listing Draft and completes the job in one transaction. A completed job returns its existing draft (idempotent 200); any other non-processing status is a new typed `ConflictError` (409 via `toHttpError`). `completeJob` also short-circuits on an already-completed job before validating. Deviation: claim + draft insert are one RPC instead of "claim, then insert", so a failed insert can never leave a completed job without a draft.
- Scene prompts: the route claims the job first (`claimJobCompletion`, conditional `status = 'processing'` update); a completed job returns its saved pack, otherwise 409; a failed pack save releases the claim (`releaseJobCompletion`). Reference image ids (explicit or tile-resolved) that are not the product's `product_images` fall back to `reference_image_id`.
- `Parent draft for tweak not found` is now a `NotFoundError`.
- Not covered: `src/cli/worker.ts` direct-DB scene completion (`completeScenePrompts`) still saves the pack then updates the job unconditionally; `DraftValidationError` still maps to 500 in `toHttpError`.
