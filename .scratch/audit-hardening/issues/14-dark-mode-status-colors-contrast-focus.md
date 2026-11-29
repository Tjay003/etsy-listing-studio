# 14: Dark-mode status colors, text on orange, and focus rings

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 12
**Status:** `ready-for-agent`
**Audit ref:** U3, U4, U5
**Estimated Effort:** Low–Medium

## Problem
- **Hard-coded light colors (U3):** about 78 hex literals in components, mostly the light-theme status pairs (`bg-[#FDE3E1] text-[#7F1D1D]`, `bg-[#FEF3C7] text-[#92400E]`, `bg-[#DDF1E4] text-[#14532D]`, `#FBEFC9`). They do not flip in dark mode, so validation banners and chips stay light. Worst files: `copywriter-pane.tsx` (lines ~686–742), `sheets-client.tsx` (22), `batch-queue-modal.tsx` (8). Default Tailwind palette classes (`bg-red-*`, `text-emerald-*`…) appear in ~33 places with the same issue.
- **White on orange (U4):** `catalog-client.tsx:859`, `batch-queue-modal.tsx:271` and `:352` use `bg-accent text-white`. The handoff rule: text on orange is always `--on-accent` (#18181B); white on #F1641E is about 3:1.
- **Missing focus styles (U5):** 13 elements use `outline-none` with no `focus-visible` replacement, so keyboard users lose their place.

## What to do
1. Replace status hex/palette classes with token pairs: `bg-ok-bg text-ok-fg`, `bg-warn-bg text-warn-fg`, `bg-info-bg text-info-fg`, `bg-danger-bg text-danger-fg`, with `border-chip border-line` on chips.
2. Replace `text-white` on `bg-accent` with `text-accent-on`.
3. Add `focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg` wherever `outline-none` is used (or a shared `.focus-ring` utility in `globals.css`).
4. Add a lint guard: an ESLint `no-restricted-syntax` rule or unit test that fails on `-[#` color classes and default palette color classes in `src/**/*.tsx` (allow the brand logo SVG).

## Files
- `src/components/studio/copywriter-pane.tsx`, `copywriter-flow-modal.tsx`, `batch-queue-modal.tsx`, `scene-studio-pane.tsx`
- `src/app/(app)/sheets/sheets-client.tsx`, `catalog/catalog-client.tsx`, `admin/admin-dashboard-client.tsx`, `_components/extension-status-dot.tsx`, `_components/extension-setup-modal.tsx`, `harvest/harvest-client.tsx`
- `src/components/scraped-details-modal.tsx`, `src/components/forensics-audit-modal.tsx`

## Acceptance Criteria
- Studio copy pane, Sheets and batch queue look correct in dark mode (compare with `design-handoff/screens/07-StudioDark.png`).
- No `text-white` on orange; every interactive element shows a visible focus ring with the keyboard.
- The guard test passes with 0 hex color classes outside the allowlist.
