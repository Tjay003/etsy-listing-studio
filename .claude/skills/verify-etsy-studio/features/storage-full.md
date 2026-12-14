# Storage full

When a Workspace has used its 2 GB storage quota, an upload is refused before anything is saved. The seller sees `Storage full: 2.0 of 2 GB used. Empty Trash or delete old products` once, above any per-file list, with a `Go to Trash` button that opens Catalog on the Trash tab. Harvest creates no product. Batches stop sending files after the first refusal. The same notice appears in Harvest, Studio drop-back, Studio cloud scene generation, the Catalog batch scene modal and the Shop Profile slot template upload.

## Sub-features

- `full-alert` shows the `role="alert"` notice with the server's message.
- `full-no-product` creates no `source_products` row when the first Harvest photo is refused.
- `full-trash-link` opens `/catalog?status=trashed` with the `Trash (N)` filter active.

## How to get to it (user POV)

- Sidebar `Harvest` → `/harvest`, section `Supplier sent photos instead?`. Drop a photo and click `Create product #NNN` while the Workspace is full.
- The other flows show the same notice: Studio `Batch Drop` scenes and `Generate` (cloud), Catalog `Batch upload scenes`, Shop Profile slot template upload.

## Driving it with drive.mjs

Preconditions:

- The doctor passes. The journey makes its own JPEG and fills the counter itself.

- **Fill.** With the `admin` (service_role) client, remember the operator Workspace's `workspace_storage_usage` row, then upsert `bytes_used = 2147483648` (2 GB).
- **Upload.** `page.goto("/harvest")`, set one photo on `#dropzone input[type="file"]`, fill the working title, click `/^Create product/`.
- **Alert.** A `role="alert"` with text `/^Storage full: 2\.0 of 2 GB used/` and a link `Go to Trash` (`href="/catalog?status=trashed"`). No `Open in Studio →` banner.
- **Side effects.** The Workspace's `source_products` count is unchanged.
- **Trash.** Click `Go to Trash`. The URL ends with `/catalog?status=trashed` and the `Trash (N)` filter button has the active `bg-accent` class.
- **Teardown.** In `finally`, upsert the remembered row back, or delete the row if there was none.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs storage-full`.

## Gotchas

- The verify instance uses `LocalDiskStorageService`. The quota still applies there because `launch.mjs` sets `SUPABASE_SERVICE_ROLE_KEY`, which turns on `QuotaGuardedStorageService`. Without it the upload would succeed.
- Harvest's pre-check reads the counter before inserting the product, so a full Workspace never gets an empty product.
- If the journey dies before `finally`, the operator Workspace stays "full" and every other upload journey fails with this alert. Rerun this journey or reset the row by hand.
- `Go to Trash` opens the active Shop Profile's Trash only.
- `result.json` `problems` lists `HTTP 507 .../products/upload` (and a matching console error). That 507 is the expected refusal, not a failure.
