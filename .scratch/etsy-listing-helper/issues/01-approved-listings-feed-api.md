# 01: Approved Listings Feed API for Etsy Helper

Status: ready
Blocked by: none

## Summary
Add `GET /api/workspaces/[workspaceId]/etsy-helper/listings` so the Chrome Extension Side Panel can fetch ready-to-list products with their latest draft copy and scrubbed scene image URLs in one request.

## Acceptance Criteria
- Authenticated via `getApiAuthContext(request, params.workspaceId)` (supports extension token + session cookies).
- Filters non-trashed products in the workspace (optional `?shopProfileId=` and `?status=approved|all`).
- Joins latest `listing_drafts` (`title`, `category`, `description`, `tags`, `review_status`) and `scene_variants` (`id`, `public_url`, `preset_key`, `approved`) ordered by `item_number` ascending.
- Returns clean JSON typed contract; handles empty workspaces cleanly.

## Verification
- Unit/integration test covering workspace scoping, draft/scene joining, and trashed product exclusion.
- `corepack pnpm typecheck` passes.

## Comments
