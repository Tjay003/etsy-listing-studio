# Harvest photo drop

A seller whose supplier sent photos instead of a link drops them on the Harvest page, optionally adds a working title and notes, and creates a numbered product. The product immediately shows in Catalog and opens in Studio.

## Sub-features

- `drop-select` selects photos into the dropzone and marks photo 1 as `1 REF`.
- `drop-fields` fills the working title and notes for the copywriter.
- `drop-create` creates product `#NNN` and shows `Open in Studio →`.
- `drop-catalog` lists the new product in Catalog.
- `drop-studio` opens the product's Studio page.

## How to get to it (user POV)

- Sidebar `Harvest`, or Catalog's `Add Products` button → `/harvest`, section `Supplier sent photos instead?`.
- Drag photos onto the dropzone, paste with Ctrl+V, or click `browse` (a hidden `input[type=file]` inside `#dropzone`).

## Driving it with drive.mjs

Preconditions:

- The doctor passes. Nothing else: the journey makes its own two JPEG fixtures.

- **Open.** `page.goto("/harvest")`. Heading `Add Products` is visible.
- **Select photos.** `page.locator('#dropzone input[type="file"]').setInputFiles([...])`. Thumbnails appear and the first reads `1 REF`.
- **Fill fields.** Fill placeholder `Hand-poured candle tin, amber glass` (working title) and `Supplier says 8 oz soy wax, cotton wick. No text listing.` (notes).
- **Create.** Click button `/^Create product/` (its label is `Create product #NNN`). A success banner `Product created as #NNN! Ready in Catalog.` shows a link named `Open in Studio →` whose href is `/studio/<productId>`.
- **Side effects.** `source_products` has a row with that id, the typed title and notes, status `draft` and `reference_image_id` set. `product_images` has 2 rows with `storage_kind` `r2` (the name is historical) and `r2_key` `workspaces/<ws>/products/<id>/raw/<n>_<file>`. The bytes exist under `.scratch/local-storage/<r2_key>`.
- **Catalog.** `page.goto("/catalog")`. The title text is visible (`getByText(title).filter({ visible: true })`).
- **Studio.** Click the visible `a[href="/studio/<id>"]` (`Studio` button in the row). The URL becomes `/studio/<id>` and `[aria-label="Vision copywriter"]` renders.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs harvest-photo-drop`.

## Gotchas

- The banner's `#NNN` is the workspace's next item number, so it grows with each run in the shared verify workspace. Assert on the product id from the link, not on the number.
- Uploaded photos are cleaned before they are stored: no metadata (`hasExif: false`), upright, same pixel size. AVIF and GIF are stored as WebP. HEIC is refused with a message that says to save it as JPEG or PNG. Photos stored before 2026-12-15 keep their metadata.
- If R2 env vars ever reached the server, `r2_key` files would not appear on local disk, and the on-disk assertion catches that.
- The bulk AliExpress URL harvest on the same page needs the Chrome extension (`Browser extension not detected`), which is not covered here.
