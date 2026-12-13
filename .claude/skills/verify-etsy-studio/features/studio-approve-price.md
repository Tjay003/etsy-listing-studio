# Studio approve and price

In a product's Studio page the seller approves a listing draft. Approve marks the draft and the product approved and saves the price the seller typed. A product with no price keeps no price: the field starts empty, never a made-up default. The approved draft then shows in the Studio rail, Catalog and the Sheets preview.

## Sub-features

- `price-empty` shows an empty `Add price` field for a product with no `quotation_price`.
- `approve` marks the draft `approved` and the product `approved`, with a `Version vN approved!` toast.
- `approve-save-failure` (not driven) shows `approved, but saving the product's price and status failed` when the product update fails.
- `status-pages` shows the product in Catalog and its approved draft in the Sheets preview.

## How to get to it (user POV)

- Catalog row `Studio` button, or sidebar `Studio` → `/studio/<productId>`.
- The bottom bar of the `Vision copywriter` pane holds the `Price $` field and the `Approve vN` button.

## Driving it with drive.mjs

Preconditions:

- The verify operator has a live product. Drive `harvest-photo-drop` first if there is none.
- The journey itself clears the product's price, sets it to `draft`, and inserts a new draft version through the service role.

- **Open.** `page.goto("/studio/<id>")`. The field with placeholder `Add price` has an empty value.
- **Approve.** Click button `Approve vN`. The text `Version vN approved!` appears.
- **Side effect.** The product row has `status` `approved` and `quotation_price` `null`; the draft row has `review_status` `approved`.
- **Status pages.** `/catalog` shows the product title. `/sheets` shows the approved draft's title.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-price`.

## Gotchas

- The journey checks the fix in commit `586e3e0` on branch `fix/top-five-proposals`. Before that fix lands, Studio fills `24.00` and the `price-empty` step fails.
- Each run adds one draft version to the newest product. The rail and Sheets then show the journey's draft title, `Verify approve price draft`, for that product.
- Sheets lists a product by its draft title, not the product title, once a draft exists.
