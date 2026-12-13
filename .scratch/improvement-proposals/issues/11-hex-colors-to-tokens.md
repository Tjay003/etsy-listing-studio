# 11: Move inline hex status colors to tokens and tighten the color guard

**Parent Spec:** [Improvement Proposals](../proposals.md) (P17)
**Blocked by:** none
**Status:** `ready-for-agent`
**Estimated Effort:** Low

## Problem
Catalog's stage dots use raw hex colors that do not flip in dark mode:
- `src/app/(app)/catalog/catalog-client.tsx:607` `bg: "#A8A29E"`
- `catalog-client.tsx:615` `bg: "#0F766E"`
- rendered through `style={{ background: stage.bg }}` at `:1744`

`tests/unit/ui-color-guard.test.ts` only scans class names (its `HEX_CLASS` / `PALETTE_CLASS` regexes), so string literals slip past it.

## What to do
1. Replace the stage `bg` values with tokens. Either:
   - existing CSS variables (`var(--…)` from the theme), or
   - Tailwind token classes, switching from `style` to `className`.
   Pick whichever the file already uses for its other stage colors.
2. Extend `ui-color-guard` to flag `"#rgb"` / `"#rrggbb"` string literals in `src/**/*.tsx`.
3. The scene preset swatches in `src/components/studio/scene-studio-pane.tsx:125-143` are decorative (they show the preset's look in both themes). Add them to an explicit allowlist in the guard, with a one-line reason.

## Files
- `src/app/(app)/catalog/catalog-client.tsx`
- `tests/unit/ui-color-guard.test.ts`

## Test first
- The extended guard fails on the current `catalog-client.tsx` (2 hits), then passes after the fix.

## Acceptance Criteria
- Stage dots look the same in light mode and use theme colors in dark mode.
- The guard catches a new `"#123456"` literal in any `.tsx` outside the allowlist.
