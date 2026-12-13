# Catalog details and trash

In Catalog a seller inspects what was scraped for a product, moves a product to Trash after confirming, finds it under the Trash filter, and restores it.

## Sub-features

- `details-open` opens the `Scraped details inspector` dialog for a row.
- `trash-confirm` asks `Move listing to Trash?` before trashing.
- `trash-filter` shows the trashed product under the `Trash (N)` filter.
- `trash-restore` restores it with the row's `Restore` button.

## How to get to it (user POV)

- Sidebar `Catalog` → `/catalog`. Each product row has `Details`, `Studio` and a trash icon button (`Move to Trash`, or `Restore` when trashed).
- The status filter strip above the search box: `All (N)`, `Draft (N)`, ..., `Trash (N)`.

## Driving it with drive.mjs

Preconditions:

- The verify operator has at least one live product. Drive `harvest-photo-drop` first; otherwise the journey fails with `PRECONDITION:`.
- The journey uses the newest live product.

- **Find row.** `page.goto("/catalog")`, heading `Catalog & Ingest`. `getByRole("row").filter({ hasText: title })` is visible.
- **Details.** Click the row's `Details` button. `getByRole("dialog", { name: "Scraped details inspector" })` shows the title. Close it with its `Close` button.
- **Trash.** Click the row's `Move to Trash` button. Dialog `Move listing to Trash?` appears. Click its `Move to Trash` button and the dialog closes. Side effect: `source_products.trashed_at` is set.
- **Trash filter.** Click button `/^Trash \(\d+\)$/`. The row is listed.
- **Restore.** Click the row's `Restore` button. Side effect: `trashed_at` returns to null.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs catalog-details-and-trash`.

## Gotchas

- Trash is optimistic: the row may stay dimmed under `All` before the server confirms. Poll the DB, not the DOM.
- The `Move to Trash` name appears twice once the dialog is open (the row button and the dialog's confirm). Scope to the dialog.
- The desktop table's select checkboxes have no accessible name (the mobile list's do: `Select #NNN`). Select rows by text, not by checkbox name.
- `Reset Built` uses the same confirm dialog with title `Reset built records?`; it is not covered yet.
