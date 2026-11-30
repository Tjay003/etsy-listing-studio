# 12: Define missing Tailwind tokens

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Audit ref:** U1
**Estimated Effort:** Low

## Problem
Classes used in components that Tailwind 3 never generates, so they silently do nothing:
- `shadow-hard-xs`: 73 uses (buttons, chips, icon badges). The preset only defines `hard-sm`, `hard-md`, `hard-lg`, `hard-accent`, so these elements have no shadow.
- `px-4.5` (`sm:px-4.5` in `scrubber/page.tsx`): not in the default v3 spacing scale.
- `backdrop-blur-xs` (2 uses): a Tailwind 4 name. The handoff also says no blur, so remove rather than define.

## What to do
1. Add `'hard-xs': '1px 1px 0 var(--shadow)'` to `boxShadow` in `tailwind.preset.cjs`. Also add it to `design-handoff/tokens/tailwind.preset.js` only if the design owner agrees; otherwise note the addition in the preset comment.
2. Add `spacing: { 4.5: '1.125rem' }` to the preset.
3. Remove `backdrop-blur-xs` (`sheets-client.tsx:916`, `scene-studio-pane.tsx:1445`).
4. Add a unit test that scans `src/**/*.tsx` for `shadow-*`, `rounded-*` and spacing classes and fails if any is not produced by the preset (compile a small CSS with the Tailwind API and check selectors exist). This stops the next silent no-op.

## Files
- `tailwind.preset.cjs`
- `src/app/(app)/sheets/sheets-client.tsx`, `src/components/studio/scene-studio-pane.tsx`
- `tests/unit/tailwind-classes.test.ts` (new)

## Acceptance Criteria
- Every `shadow-hard-xs` element shows a 1px hard shadow in light and dark themes.
- The new test fails if an undefined token class is added.

## Comments
- Added `boxShadow['hard-xs']` and `spacing['4.5']` to `tailwind.preset.cjs`. The design-handoff preset was not touched (no design-owner sign-off yet); the preset comment records both as app-only additions.
- Removed both `backdrop-blur-xs` uses.
- New `tests/unit/tailwind-classes.test.ts` compiles every shadow / rounded / blur / numeric-spacing class from `src/**/*.tsx` with the preset and fails on any class that produces no CSS. It also caught `py-0.2` in `batch-queue-modal.tsx` (not a v3 value), changed to `py-0.5`.
