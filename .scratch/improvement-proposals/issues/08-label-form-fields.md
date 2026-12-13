# 08: Label the Studio editor fields, Harvest URL box and Catalog search

**Parent Spec:** [Improvement Proposals](../proposals.md) (P12)
**Blocked by:** none
**Status:** `ready-for-agent`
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
