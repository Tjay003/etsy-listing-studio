# Catalog details and trash

In Catalog a seller inspects what was scraped for a product, moves a product to Trash after confirming, finds it under the Trash filter, and restores it.

## Sub-features

- `details-open` opens the `Scraped details inspector` dialog for a row.
- `trash-confirm` asks `Move listing to Trash?` before trashing, and says the product can be restored for 30 days and is then deleted for good.
- `trash-filter` shows the trashed product under the `Trash (N)` filter.
- `trash-restore` restores it with the row's `Restore` button.

## How to get to it (user POV)

- Sidebar `Catalog` → `/catalog`. Each product row has `Details`, `Studio` and a trash icon button (`Move to Trash`, or `Restore` and `Delete forever` when trashed).
- The status filter strip above the search box: `All (N)`, `Draft (N)`, ..., `Trash (N)`.

## Driving it with drive.mjs

Preconditions:

- The verify operator has at least one live product. Drive `harvest-photo-drop` first; otherwise the journey fails with `PRECONDITION:`.
- The journey uses the newest live product.

- **Find row.** `page.goto("/catalog")`, heading `Catalog & Ingest`. `getByRole("row").filter({ hasText: title })` is visible.
- **Details.** Click the row's `Details` button. `getByRole("dialog", { name: "Scraped details inspector" })` shows the title. Close it with its `Close` button.
- **Trash.** Click the row's `Move to Trash` button. Dialog `Move listing to Trash?` appears with `You can restore it for 30 days. After that it is deleted for good, with its photos.` Click its `Move to Trash` button and the dialog closes. Side effect: `source_products.trashed_at` is set.
- **Trash filter.** Click button `/^Trash \(\d+\)$/`. The row is listed.
- **Restore.** Click the row's `Restore` button. Side effect: `trashed_at` returns to null.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs catalog-details-and-trash`.

## Gotchas

- Trash is optimistic: the row may stay dimmed under `All` before the server confirms. Poll the DB, not the DOM.
- `Delete forever` is covered by [catalog-delete-forever](./catalog-delete-forever.md), not here.
- The `Move to Trash` name appears twice once the dialog is open (the row button and the dialog's confirm). Scope to the dialog.
- Row and select-all toggles have role `checkbox` (`Select #NNN`, `Select all products`; on the mobile list, `Select all (N)`). Select-all is `aria-checked="mixed"` when only some visible rows are ticked. The batch bar's `Select all (N)` is a plain button: it only shows while nothing is selected.
- `Reset Built` uses the same confirm dialog with title `Reset built records?`; it is not covered yet.
