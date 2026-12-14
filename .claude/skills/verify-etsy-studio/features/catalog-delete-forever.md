# Catalog delete forever

In the Catalog's Trash tab a seller can permanently delete a product right away instead of waiting 30 days. After confirming, the product, its photos and its scenes are gone and the Workspace's storage usage drops. Products that are not in Trash never offer it.

## Sub-features

- `delete-forever-trash-only` shows `Delete forever` next to `Restore` on trashed rows, never on live rows.
- `delete-forever-confirm` asks `Delete forever?` first; `Cancel` changes nothing.
- `delete-forever-removes` deletes the product row, its image rows and its stored files, and nothing of any other product.

## How to get to it (user POV)

- Sidebar `Catalog` → `/catalog` → `Trash (N)` in the status filter strip. Each row has a `Restore` and a `Delete forever` icon button.
- `Go to Trash` in the Storage full notice opens the same tab.

## Driving it with drive.mjs

Preconditions:

- The doctor passes. The journey makes its own two products (one to delete, one that must survive).

- **Create.** On `/harvest`, create `Verify delete forever <stamp>` and `Verify keep me <stamp>` with one photo each.
- **Live row.** `page.goto("/catalog")`. The row has no `Delete forever` button.
- **Trash.** Click the row's `Move to Trash`, confirm in dialog `Move listing to Trash?`, then click `/^Trash \(\d+\)$/`. The row now has `Restore` and `Delete forever`.
- **Cancel.** Click `Delete forever`. `getByRole("dialog", { name: "Delete forever?" })` names the product and says `This can't be undone.` Click `Cancel`: the row and the stored photo are still there.
- **Confirm.** Click `Delete forever` again, then the dialog's `Delete forever`. Toast `Deleted #NNN forever`, and the row disappears.
- **Side effects.** The `source_products` and `product_images` rows are gone, no file is left under `.scratch/local-storage/workspaces/<ws>/products/<pid>/`, and `workspace_storage_usage.bytes_used` went down. The other product keeps its row and photo. After a reload the deleted product does not come back.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs catalog-delete-forever`.

## Gotchas

- This journey deletes data on purpose and cannot put it back. It only deletes the product it created. `Verify keep me <stamp>` stays in the verify workspace.
- The `Delete forever` name appears twice once the dialog is open (the row button and the dialog's confirm). Scope to the dialog.
- Local disk storage deletes files, not folders, so an empty product folder can stay behind. Check for files.
- With `STORAGE_DELETE_DRY_RUN=true` the server refuses with a 409 and the row stays in Trash.
- The automatic purge after 30 days has no UI. It runs in `GET /api/cron/storage-maintenance` and is covered by `tests/unit/trash-purge.test.ts` and `tests/integration/trash-purge.test.ts`. Calling that route on a local instance purges every expired product in the shared local database, so use `?dryRun=1`.
