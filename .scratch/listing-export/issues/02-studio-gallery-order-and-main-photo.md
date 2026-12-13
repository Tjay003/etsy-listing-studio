# 02: Studio: drag approved photos into Gallery Order with a Main Photo

**Parent Spec:** [Listing Export](../spec.md) (decisions B2–B6)
**Blocked by:** 01
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `studio`, `ui`, `api`
**Estimated Effort:** Medium (2–3 h)

## Problem
The Operator cannot choose which approved Scene Variant is the Etsy thumbnail, or the order of the rest:
- Studio lists scenes newest first (`src/services/scene-generation-service.ts:400`).
- The "In gallery · #n" pill shows the index in the whole grid, not a gallery position (`src/components/studio/scene-studio-pane.tsx:1732`).
- The current pack export zips approved scenes in whatever order Postgres returns (`src/services/listing-pack-export-service.ts:228`, `:326`).

## What to do
1. **Pure helpers.** New `src/lib/domain/photo-order.ts`, with no server imports:
   - `orderGalleryPhotos(variants)`: approved only, sorted by `position` asc (nulls last), then `created_at` asc, then `id`.
   - `sceneLabel(presetKey, position)`: the Scene Preset name (`marble_wood_hero` → "Marble & wood hero", same names as `src/services/image-provider-adapter.ts:62` and `scene-studio-pane.tsx:122-147`). For `external_i2i_upload` or unknown keys it returns `main photo` for position 1, else `photo`. Keep one name map in this module and have `scene-studio-pane.tsx` `PRESET_OPTIONS` reuse its names if that stays simple.
   - `galleryFileName(index, label, ext = "jpg")`: index 1 is always `01-main.jpg`. Later photos are `NN-<slug(label)>.jpg`; the slug is lowercase a–z0–9 and `-`, max 40 characters.
   - `ETSY_MAX_PHOTOS = 20`.
2. **Server.**
   - New `setGalleryOrder(db, { workspaceId, productId, orderedIds })` in `scene-generation-service.ts`. `orderedIds` must be exactly the product's approved ids (same set, no duplicates), else throw `ValidationError`. Then write `position = index + 1` for each.
   - `setVariantApproval` (`:412-447`): approving sets `position = (max approved position) + 1`; un-approving sets `position = null`.
   - `uploadScrubbedScenesBatch` (`src/services/scene-prompt-service.ts:426-504`) inserts `approved: true` (`:480`), so it appends positions in upload order.
   - New route `PUT /api/workspaces/[workspaceId]/products/[productId]/scenes/order`, body `{ orderedIds: string[] }`. Use `getApiAuthContext` and `toHttpError` like `scenes/[variantId]/route.ts`.
3. **Old export follows the order now.** It is a cheap tracer, and the old routes live until ticket 08. In `createListingPackZip` (`:228`) and `createBatchListingPacksZip` (`:326`), use `orderGalleryPhotos` instead of `filter(approved)`.
4. **Studio UI** (`scene-studio-pane.tsx`, gallery card `:1668-1797`):
   - Add a "Gallery order" strip above the variants grid: thumbnails of approved photos in Gallery Order.
   - Native HTML5 drag-and-drop, plus "Move earlier" / "Move later" icon buttons with `aria-label`s on each item. No new dependency.
   - The first item gets a "Main photo" badge. Each item shows its number.
   - On drop or move, update optimistically, call `PUT …/scenes/order`, and roll back with an error toast on failure.
   - Fix the grid pill: show "In gallery · #<gallery position>" from `orderGalleryPhotos`, not `idx + 1`.
   - Over 20 approved photos: show a non-blocking warning, "Etsy shows up to 20 photos. Photos after #20 won't be used on Etsy." Use existing warning tokens (no hex, see `ui-color-guard`).
   - `handleToggleApproval` (`:702-734`): use the `variant` returned by the PATCH so the new `position` is in state.
5. Add **Gallery Order** and **Main Photo** to `GLOSSARY.md` (Image & Asset Pipeline).

## Files
- new `src/lib/domain/photo-order.ts`
- `src/services/scene-generation-service.ts`
- `src/services/scene-prompt-service.ts`
- new `src/app/api/workspaces/[workspaceId]/products/[productId]/scenes/order/route.ts`
- `src/components/studio/scene-studio-pane.tsx`
- `src/services/listing-pack-export-service.ts`
- `GLOSSARY.md`
- verify journey `.claude/skills/verify-etsy-studio/features/studio-approve-export.md` + `scripts/journeys/studio-approve-export.mjs`
- tests below

Sequential: `scene-studio-pane.tsx` and `scene-generation-service.ts` are edited again by 03. Do not run 03 until this one is merged.

## Tests (write first)
- **Unit** `tests/unit/photo-order.test.ts`, red first:
  - nulls last
  - tie-break by `created_at`, then `id`
  - unapproved excluded
  - `galleryFileName(1, …)` is `01-main.jpg` whatever the label
  - slugging and padding (`02-hand-held-lifestyle.jpg`, `10-photo.jpg`)
  - `sceneLabel` for a known preset, for `external_i2i_upload`, and for an unknown key
- **Integration** `tests/integration/scene-api-routes.test.ts`, extending the `:150` case:
  - Approve appends the next position; un-approve clears it.
  - `PUT /scenes/order` persists the new order.
  - It returns 400 for a missing, extra, unapproved or other-product id.
  - Another workspace gets 404.
- **Unit** `tests/unit/listing-pack-export-service.test.ts`: the pack names `scene-01` after the photo with `position = 1`, not the first row returned.
- **Verify journey** (`studio-approve-export`):
  - After the two drop-backs, click "Move earlier" on the second gallery item.
  - Assert in the DB that its `position` is 1.
  - Assert that the pack's `scene-01-…` is the moved photo. Compare its byte size or a hash with the dropped source file.
  - Remove the Gotcha line "It does not assert scene order inside the pack".

## Acceptance criteria
- Dragging (or using "Move earlier") changes the order, the first photo shows "Main photo", and the order survives a page reload.
- Approving a photo puts it last in the gallery. Un-approving removes it from the strip.
- With 21 approved photos, the warning shows and nothing is blocked.
- The current `Pack (.zip)` puts the Main Photo in `scene-01-…`.

## Verification
Local Supabase only. Ticket 01 must be applied locally (`corepack pnpm db:migrate:local`). Never use `.env.local`. Run `corepack pnpm check`, the integration file, and `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-export`. Production needs ticket 01 pushed (`npx supabase db push`) before this merges.
