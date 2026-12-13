# Sheets: approved only, and re-sync on re-approve

Only listings with an approved Listing Draft can go to the Google Sheet. When a listing that was synced before is re-approved (or its price changes), the app marks its row pending again and re-sends it once in the background.

## Sub-features

- `needs-approval` shows a `Needs approval` pill, a disabled `Sync` button and `Not sent` for a listing with no approved draft. The page button reads `Sync N approved rows`.
- `studio-sync-gate` disables Studio's `Sync to Sheet` until the shown version is approved (tooltip `Approve this version first`).
- `resync-on-approve` clears `source_products.last_synced_at` when a previously synced listing is approved, then tries the sync. With no webhook URL it shows `Sheet row not updated: … It is pending on the Sheets page.`
- `resync-on-price` (not driven) does the same when Catalog or Studio changes the price of an approved, previously synced listing.

## How to get to it (user POV)

Sidebar `Export` → `/sheets` (Sheet preview list). Studio `/studio/<id>` bottom bar: `Approve vN`, `Sync to Sheet`.

## Driving it with drive.mjs

Preconditions: the verify operator has a product (drive `harvest-photo-drop` or `studio-approve-export` first). The journey un-approves that product's drafts, sets `last_synced_at` to an hour ago, and inserts a new draft with a unique title, all through the service role.

1. `/sheets`: the row with the new title shows `Needs approval` and a disabled `Sync`.
2. `/studio/<id>`: `Sync to Sheet` is disabled. Click `Approve vN`; `Version vN approved!` and the `Sheet row not updated … pending` toast appear.
3. Side effect: product `status` is `approved` and `last_synced_at` is `null`.
4. `/sheets`: the row shows `Approved` and an enabled `Sync`.

Run it: `node .claude/skills/verify-etsy-studio/scripts/drive.mjs sheets-approved-resync`.

## Gotchas

- Sheet preview rows are cards, not `<tr>`. The journey finds the block that holds the title and a `Sync` button.
- The verify shop has no webhook URL, so the background re-sync always fails with a 422. That is the expected path, recorded in `problems`.
