# 11: Move inline hex status colors to tokens and tighten the color guard

**Parent Spec:** [Improvement Proposals](../proposals.md) (P17)
**Blocked by:** none
**Status:** `resolved`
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

## Comments
- `src/app/(app)/catalog/catalog-client.tsx`: the stage dots already take CSS variables through `style={{ background: stage.bg }}`, so the two hex values became theme variables like the other stages: Draft `#A8A29E` → `var(--muted)`, Needs Images `#0F766E` → `var(--info-fg)`. No new tokens were added. Light mode is close but not pixel-identical: Draft is a darker warm gray (`#5B5750`), Needs Images is dark blue (`#1E3A8A`) instead of teal. In dark mode they flip to `#A8A196` (almost the old Draft gray) and `#A5BFFF`. If the exact old light colors matter, the next step is two `--stage-*` tokens in `src/app/tokens.css`.
- `tests/unit/ui-color-guard.test.ts`: new `hexLiterals` check flags string literals that are only a hex color (`"#rgb"`, `"#rgba"`, `"#rrggbb"`, `"#rrggbbaa"`, any quote style) in `src/**/*.tsx`. `HEX_LITERAL_ALLOWLIST` lists `src/components/studio/scene-studio-pane.tsx` with its reason (decorative preset swatches). It has a unit case for the matcher too (catches `"#A8A29E"`, `'#fff'`, `` `#123456` ``; ignores `"#section"`, `"bg-[#FDE3E1]"`, `"#12345"`).
- Verified: the new scan test failed with exactly the 2 catalog hits before the fix and passes after; whole guard file 6/6.
