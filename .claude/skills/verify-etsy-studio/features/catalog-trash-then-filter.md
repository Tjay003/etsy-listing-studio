# Catalog trash, then filter

A seller who moves a product to Trash and clicks a filter tab right away sees the new list, not the old one. The product shows under Trash even when the page was still refreshing at the click.

## Sub-features

- `trash-then-filter-fresh` shows the trashed product under `Trash (N)` after a click during the refresh.

## How to get to it (user POV)

- Sidebar `Catalog` → `/catalog` → a row's `Move to Trash` → confirm → `Trash (N)` in the status filter strip, without waiting.

## Driving it with drive.mjs

Preconditions:

- The doctor passes. The journey makes its own product.

- **Create.** On `/harvest`, create `Verify trash then filter <stamp>` with one photo.
- **Hold the refresh.** `page.route` holds the first `/catalog` request with the `rsc: 1` header.
- **Trash.** Click the row's `Move to Trash` and confirm. `source_products.trashed_at` is set while the refresh is still held.
- **Filter.** Click `/^Trash \(\d+\)$/`, then let the held request go.
- **Result.** The product's row appears with a `Restore` button within 15 seconds.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs catalog-trash-then-filter`.

## Gotchas

- Without the hold, the refresh usually finishes before the click and the journey would pass even with the bug.
- The product stays in Trash in the verify workspace.
