# Studio approve and export

A seller creates a product from a supplier photo, drops generated scenes into Studio, puts them in Gallery Order (Main Photo first), edits one photo's alt text, types a price, approves the draft and downloads the listing pack. The pack is a ZIP with `listing.txt`, `listing.json` and one `scene-NN-<preset>.jpeg` per approved scene, in Gallery Order. The scenes carry no EXIF, and the copy files hold the approved draft's title, category, tags and description plus the typed price.

## Sub-features

- `scene-batch-drop` saves dropped images as scrubbed, approved scene variants with a `Scrubbed & saved N clean scenes` message. They join the end of the Gallery Order (`position` 1, 2).
- `gallery-order` shows a `Gallery order` strip of approved photos. #1 carries a `Main photo` badge. `Move photo N earlier` / `Move photo N later` (and drag on the thumbnail) save `position` through `PUT …/scenes/order`. The order survives a reload.
- `alt-text` gives each strip photo an `Alt text` box (label `Alt text for photo N`), prefilled with the template default `<listing title> – <scene label>` and marked `default`. It saves on blur through `PATCH …/scenes/<id>` `{ alt_text }`. No AI request.
- `approve-with-price` marks the draft and the product `approved` and saves the typed `quotation_price`, with a `Version vN approved!` toast.
- `pack-export` downloads `listing-pack-<item>-<slug>.zip` from the `Pack (.zip)` button.
- `pack-contents` holds the copy files and EXIF-free scene photos for the approved draft.

## How to get to it (user POV)

- Sidebar `Harvest` → drop a photo in the dropzone, type a title, `Create product` → `Open in Studio →`.
- In `/studio/<productId>`, the `Batch Drop Generated Scenes` card is shown when cloud scene generation is off (always under the harness).
- The `Gallery order` strip sits at the top of the `Scene variants` card once at least one scene is approved.
- The bottom bar of the `Vision copywriter` pane holds the `Price $` field, `Approve vN` and `Pack (.zip)`.

## Driving it with drive.mjs

Preconditions:

- None. The journey creates its own product, so it never touches products other journeys use.
- It inserts one listing draft (v1) through the service role, because a draft only comes from the copy worker or a paid API.

- **Seed.** `/harvest`: set the dropzone file input, fill the title, click `Create product`, read the product id from `Open in Studio →`.
- **Scenes.** `/studio/<id>`: set the Batch Drop card's file input with two EXIF-carrying JPEGs. Wait for `Scrubbed & saved 2 clean scenes`. Two `scene_variants` rows exist, both `approved`.
- **Gallery order.** Positions are `{1, 2}`. The journey reads both stored scenes through `/api/storage/<r2_key>` and records their mean colour (the two inputs are blue and red). Photo #1 shows `Main photo`, #2 does not. Click `Move photo 2 earlier`. In the DB the moved row now has `position` 1 and the other 2. After `page.reload()`, strip item #1's `<img src>` is the moved row's `r2_key` and it shows `Main photo`.
- **Alt text.** Photo 2's box holds `<draft title> – photo 2` and is marked `default`. Fill photo 1's box with `Brass lamp on oak desk` and press Tab. In the DB the moved row's `alt_text` is that text; the other row's `alt_text` stays `null`. No non-GET request to `/jobs`, `scene-prompts`, copywriting, `…/scenes` generation or a provider host fires during the edit.
- **Approve.** Fill `Add price` with `18.50`, click `Approve v1`, wait for `Version v1 approved!`. The product row has `status` `approved` and `quotation_price` `18.50`; the draft has `review_status` `approved`.
- **Export.** Click `Pack (.zip)` and save the download under `downloads/`.
- **Pack.** The ZIP holds exactly `listing.json`, `listing.txt`, `scene-01-external_i2i_upload.jpeg`, `scene-02-external_i2i_upload.jpeg`. Both scenes decode as JPEG with no EXIF (`sharp`). `scene-01-…`'s mean colour matches the moved photo and not the former #1 (the pack re-encodes, so bytes are not compared). `listing.json` `listing` equals the draft's title, category, tags and description with price `18.50`; `listing.txt` holds the same fields and `PRICE: $18.50`.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-export`.

## Gotchas

- The listing draft is inserted directly in the DB. Copy comes from the CLI worker (`cli_queue` mode) or a paid API, and the harness runs neither. Scenes do go through the real UI (Batch Drop), so their scrubbing is the app's own.
- Reordering is driven with the `Move photo 2 earlier` button, not native drag-and-drop (Playwright's HTML5 drag is unreliable). Both paths call the same `PUT …/scenes/order`.
- The more-than-20-photos warning is not driven here (it would need 21 drops). It only shows a message and never blocks.
- The journey never clicks `Sync to Sheet`. The Sheets webhook needs a real https Apps Script URL, and the verify shop has none.
- It does not cover the Vercel 4.5 MB function response limit on export ZIPs (proposal P19). Local `next dev` streams any size, and the journey's scenes are a few KB each.
- The Studio page may log `404` console errors for raw photos of older verify products. Those products were created from another checkout, whose `.scratch/local-storage/` holds their bytes. They are recorded in `problems` and do not fail the drive.
- Each run adds one product (`Verify export lamp <time>`) to the verify workspace. It becomes the newest product, which `studio-approve-price` and `catalog-details-and-trash` then act on.
