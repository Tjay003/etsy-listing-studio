# 02: Extension Side Panel "Etsy Helper" Tab

Status: ready
Blocked by: 01

## Summary
Add a `Clipper | Etsy Helper` mode switcher to `extension/sidepanel.html` / `sidepanel.js` / `sidepanel.css` so users can browse ready listings, copy Title/Category/Description/Tags/Price in 1 click, drag/download scrubbed scenes, and mark items Published.

## Acceptance Criteria
- Top tab bar switches cleanly between `Clipper` and `Etsy Helper` without losing active Clipper queue state.
- Listing picker shows `#itemNumber`, thumbnail, title, and `Approved` / `Scenes Ready` badges with search filter.
- 1-click **Copy** buttons for Title, Category, Description, Tags (`tags.join(", ")`), and Price (`quotation_price`), with `Copied ✓` feedback.
- Scrubbed scene thumbnails support direct drag-and-drop or 1-click download.
- **Mark Published** button `PATCH`es `/api/workspaces/[workspaceId]/products/[productId]` with `{ status: "published" }` and updates the list.

## Verification
- `corepack pnpm extension:check` passes.
- Unit tests for pure formatting/state helpers in `tests/unit/extension-sidepanel.test.ts`.

## Comments
