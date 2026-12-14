# Etsy Listing Studio verification map

This directory is the maintained source for verifying what a seller can do in Etsy Listing Studio. Read this index before driving the app, then use the matching feature file as the recipe. Each feature has a runnable journey at `../scripts/journeys/<feature>.mjs`.

## Baseline preconditions

- Local Supabase is up (`corepack pnpm db:start`, API `http://127.0.0.1:55421`). Never reset it: it is shared with `pnpm dev` and the integration tests.
- The verify server was started by `node .claude/skills/verify-etsy-studio/scripts/launch.mjs` and is at `http://127.0.0.1:3099`.
- `node .claude/skills/verify-etsy-studio/scripts/doctor.mjs` exits 0.
- The operator journeys act as `verify-operator@studio.local` (default `cli_queue` copy mode, 0 credits until granted). The admin journey acts as `verify-admin@studio.local`, which `launch.mjs` sets as the only `PLATFORM_ADMIN_EMAILS` entry.
- There is no seed data. `harvest-photo-drop` creates the products the other operator journeys need.

## Driving conventions

- Drive through `node .claude/skills/verify-etsy-studio/scripts/drive.mjs <feature>`. Use `all` instead of a feature to run every journey. Journeys run serially against the one instance, never in parallel.
- Prefer ARIA roles and accessible names. The catalog has a hidden mobile list and a visible desktop `<table>` at 1440px, so scope to `getByRole("row")` or `.filter({ visible: true })`.
- Journeys that change data put it back where practical. Trash is restored (except in `catalog-delete-forever`, which deletes a product it created, and `catalog-trash-then-filter`, which leaves its own product in Trash); the admin grant and queued jobs remain in the verify workspace, which is harmless.

## Proof and skip reporting

- Evidence lands in `.verify-evidence/<timestamp>-<feature>/`: `NN-<step>.png` for each step, `video.webm`, `inputs/`, `downloads/`, and `result.json` with `facts` (side effects) and `problems` (console errors and 5xx responses).
- A pass needs both the visible state and the side effect in `facts`: DB rows, bytes on disk, or a downloaded file's metadata.
- A missing precondition fails with `PRECONDITION:`. Report it with the journey name. Do not substitute a different entry point and call the feature verified.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph of user-visible behavior, then exactly four H2s in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with drive.mjs` (starting with `Preconditions:`), `Gotchas`.

## Features

- [Harvest photo drop](./harvest-photo-drop.md) covers creating a product from raw supplier photos and seeing it in Catalog and Studio.
- [Catalog details and trash](./catalog-details-and-trash.md) covers the scraped-details inspector, Move to Trash with confirmation, the Trash filter, and Restore.
- [Catalog delete forever](./catalog-delete-forever.md) covers permanently deleting a trashed product (row, photos, storage usage) after confirming, and leaving other products alone.
- [Catalog trash, then filter](./catalog-trash-then-filter.md) covers clicking the Trash tab while the list is still refreshing after Move to Trash.
- [Studio copywriter queue](./studio-copywriter.md) covers queueing vision copy for a product in the $0 CLI-worker mode.
- [Studio approve and price](./studio-approve-price.md) covers approving a draft without inventing a price, then seeing it in Catalog and Sheets.
- [Studio approve and export](./studio-approve-export.md) covers dropping scenes, reordering the gallery (Main Photo), editing alt text, approving with a typed price, and the browser-built Listing Export (`listing.xlsx` + `images/`) from Studio and from a Catalog selection, with clean photos, photo links and copy that matches the draft.
- [Sheets approved only and re-sync](./sheets-approved-resync.md) covers sending only approved listings to the sheet and marking a re-approved row pending for re-sync.
- [Sheets script version](./sheets-script-version.md) covers the Apps Script version notice and the v4 update steps.
- [Cleaner (metadata scrubber)](./scrubber.md) covers uploading an image, reading its forensics audit, and downloading the clean copy.
- [Admin credit grant](./admin-credit-grant.md) covers a platform admin granting credits to a workspace and the resulting wallet and ledger.
- [Shop profile save](./shop-profile-save.md) covers editing a shop profile, and keeping the typed edits when the save is rejected.
- [Storage full](./storage-full.md) covers the Storage full alert and Go to Trash link when a Workspace is at its 2 GB quota, with no product created.
