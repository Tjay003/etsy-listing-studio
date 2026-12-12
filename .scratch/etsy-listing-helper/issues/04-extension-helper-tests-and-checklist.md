# 04: Extension Helper Tests & Manual QA Checklist

Status: ready
Blocked by: 02, 03

## Summary
Verify the end-to-end Extension Etsy Listing Helper across API, unit tests, and manual Etsy Seller Manager smoke testing.

## Acceptance Criteria
- All unit tests and `corepack pnpm extension:check` + `corepack pnpm typecheck` pass.
- Manual QA checklist verified on Etsy's listing editor:
  - Copy & Fill Title (<= 140 chars)
  - Copy & Fill Description (preserves line breaks)
  - Copy & Fill 13 Tags (each <= 20 chars, all 13 added)
  - Drag scrubbed scene images from Side Panel into Etsy's photo uploader
  - Mark Published updates Catalog status to `published`

## Verification
- `npx vitest run` for new/updated unit tests passes.
- `corepack pnpm extension:check` and `corepack pnpm typecheck` exit 0.

## Comments
