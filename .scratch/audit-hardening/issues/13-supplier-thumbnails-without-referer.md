# 13: Load supplier thumbnails without a referer

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Audit ref:** U2
**Estimated Effort:** Low

## Problem
Supplier images are hotlinked from `alicdn` CDNs via `<img src={remote_url}>`. AliExpress blocks requests with a foreign `Referer`, so some thumbnails render as broken images (visible on #001 and #002 in the Nov 22 Catalog screenshot). None of the 26 `<img>` tags in `src/` set `referrerPolicy`.

## What to do
1. Add a small `SupplierImage` component (`src/components/supplier-image.tsx`) that renders `<img referrerPolicy="no-referrer" loading="lazy" decoding="async">`, with an `onError` fallback to `/placeholder.svg` and the design's neutral tile.
2. Use it everywhere a `remote_url` can be shown: Catalog table and grid, Studio listing rail and reference strip, scraped details modal, scene studio pane, harvest results.
3. Leave `/api/storage/...` images as they are (same-origin).
4. Optional follow-up (not this ticket): proxy and cache supplier thumbnails server-side through the ticket 09 fetch guard.

## Files
- `src/components/supplier-image.tsx` (new)
- `src/app/(app)/catalog/catalog-client.tsx`, `src/components/studio/listing-rail.tsx`, `src/components/scraped-details-modal.tsx`, `src/components/studio/scene-studio-pane.tsx`, `src/app/(app)/studio/[productId]/studio-view.tsx`

## Acceptance Criteria
- Supplier thumbnails that load in a fresh browser tab also load inside the Catalog and Studio.
- A dead image URL shows the placeholder, not the browser's broken-image icon.

## Comments
- New `src/components/supplier-image.tsx` (`SupplierImage`): `referrerPolicy="no-referrer"`, lazy + async decode, `bg-bg-2` neutral tile, falls back to `/placeholder.svg` on a missing or dead `src` (resets when `src` changes). Unit test: `tests/unit/supplier-image.test.ts`.
- Swapped in for every `<img>` that can show a `remote_url`: Catalog grid + table, batch queue modal thumbnail, listing rail, scraped details modal, Studio view image strip, scene studio pane (Flow reference x2, per-item reference, compare "original").
- Deviation: `harvest-client.tsx` renders no `<img>` today, so nothing changed there. Scene variants (`public_url`, our storage), settings tutorial images, Discord avatars and the brand logo keep plain `<img>`.
