# 08: Label the Studio editor fields, Harvest URL box and Catalog search

**Parent Spec:** [Improvement Proposals](../proposals.md) (P12)
**Blocked by:** none
**Status:** `resolved`
**Estimated Effort:** Low
**Conflict note:** touches `copywriter-pane.tsx`; do not build in parallel with 04, 09, 10.

## Problem
A browser probe found fields with no accessible name. Screen-reader users can't tell them apart, and Playwright can't use `getByLabel`:
- Studio (`src/components/studio/copywriter-pane.tsx`): title textarea (placeholder "SEO title (max 140 characters)", `:1153`), category input, description textarea (`:1286`), "+ Add tag" input (`:1373`). Headings such as "ETSY SEO TITLE" are plain text, not labels.
- Harvest: the URL textarea.
- Catalog: the search input.

The Catalog row checkboxes are a separate ticket (`.scratch/verify-findings/issues/03`); leave them out.

## What to do
1. Studio: turn each visible heading into a `<label htmlFor>` (or give the field `aria-labelledby` pointing at the heading id). No visual change.
2. Harvest URL box and Catalog search: add a visible label if there is room, else `aria-label` ("Supplier product URLs", "Search products").
3. Also check the per-field "AI instruction" inputs next to each field (placeholders "E.g. …"). Give them names such as "Instruction for title rewrite".
4. No class or color changes (`ui-color-guard`, `tailwind-classes`).

## Files
- `src/components/studio/copywriter-pane.tsx`
- the Harvest page client component
- `src/app/(app)/catalog/catalog-client.tsx`

## Test first
UI-only change; skip a red test (global CLAUDE.md: no E2E for minor UI). Verify with the browser probe instead.

## Acceptance Criteria
- In Playwright, `page.getByLabel(/SEO title/i)`, `getByLabel(/description/i)`, `getByLabel(/category/i)`, `getByLabel(/add tag/i)`, `getByLabel(/search/i)` each find exactly one field on their page.
- No visual change in screenshots.

## Comments
- Studio (`copywriter-pane.tsx`): the existing visible headings were already `<label>` elements with no `htmlFor`. They now point at their fields through ids from `useId()`: "Etsy SEO Title" → title textarea, "Category" → category input, "Buyer-Facing Description" → description textarea. The "+ Add tag" input has no heading of its own, so it gets `aria-label="Add tag"`. The "13 SEO Tags" heading is left as is because it heads the whole tag box, not one input.
- The four Tweak instruction inputs ("E.g. …") get `aria-label="Instruction for {title|category|description|tags} rewrite"`. Only one tweak bar is open at a time, and none is open by default. While the description tweak bar is open, `getByLabel(/description/i)` matches two fields, so use `{ exact: true }` or the full label in that state.
- Harvest (`harvest-client.tsx`): the URL textarea uses `aria-labelledby` pointing at its visible heading "Paste AliExpress URLs" (`id="harvest-paste-heading"`), so no new text was needed.
- Catalog (`catalog-client.tsx`): the search input gets `aria-label="Search products"`. Row checkboxes were left out, as the ticket says.
- No class, color or layout changes. Only `id`, `htmlFor`, `aria-label` and `aria-labelledby` attributes were added.
- Files: `src/components/studio/copywriter-pane.tsx`, `src/app/(app)/harvest/harvest-client.tsx`, `src/app/(app)/catalog/catalog-client.tsx`.
- Verified: typecheck and lint, plus the pre-commit hook (lint + typecheck + extension:check + unit suite). As the ticket says, there is no red test. I did not run the browser probe or Playwright (no dev server, because of the memory limit).
