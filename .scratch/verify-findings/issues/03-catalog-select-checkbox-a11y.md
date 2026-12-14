# 03: Catalog: accessible select checkboxes

**Parent Spec:** [Verify-skill findings](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Estimated Effort:** Small

## Problem
Catalog row selection uses icon-only `<button>`s (`CheckSquare` / `Square` icons). Screen readers can't tell what they select or whether they are checked. Automated tests can't target them by role either.

In `src/app/(app)/catalog/catalog-client.tsx`:
- Desktop table row button (`:2390`): no `aria-label`, no `type="button"`, no checked state. Its accessible name is empty.
- Desktop header "select all" button (`:2346`): only `title="Select All"`, no checked state, no `type="button"`.
- Mobile row button (`:2172`) has `aria-label={`Select ${p.itemNumberFormatted}`}` but no checked state.
- Mobile header select-all (`:2131`) and the batch bar "Select all (N)" (`:1912`) have visible text but no checked state.

## What to do
1. On every row and select-all toggle, add `type="button"`, `role="checkbox"` and `aria-checked={isSelected}`. For select-all, use `"mixed"` when only some products are selected.
2. Desktop row: `aria-label={`Select ${p.itemNumberFormatted}`}`, the same text as mobile. Desktop header: `aria-label="Select all products"` (keep `title` if wanted).
3. Mark the icons `aria-hidden="true"`.
4. No visual change. Follow the UI guard tests (`tests/**/ui-color-guard*`, `tailwind-classes*`).

## Test first
- Component or unit test: render a catalog with 2 products. `getByRole("checkbox", { name: "Select #001" })` exists, starts `aria-checked="false"`, and becomes `"true"` after a click. The select-all checkbox shows `"mixed"` with 1 of 2 selected.

## Acceptance Criteria
- Every select control in the Catalog has an accessible name and exposes checked state.
- `node .claude/skills/verify-etsy-studio/scripts/drive.mjs catalog-details-and-trash` still passes. Optionally extend it to select a row via `getByRole("checkbox", { name: /^Select #/ })`.

## Resolution
- New `src/components/select-checkbox.tsx`, used by the desktop and mobile row and select-all toggles.
- The batch bar's "Select all (N)" stays a plain button. It only shows while nothing is selected and goes away when clicked, so it has no checked state to expose.
- Also fixed: select-all compared counts only, so two selected rows plus a search showing two other rows looked fully ticked.
- Tests: `tests/unit/select-checkbox.test.ts`. The repo has no DOM test setup, so click and Space are covered by the `catalog-details-and-trash` journey.
