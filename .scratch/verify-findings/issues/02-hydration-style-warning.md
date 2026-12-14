# 02: Fix the `style` hydration warning

**Parent Spec:** [Verify-skill findings](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Type:** diagnose then fix
**Estimated Effort:** Small (cause unknown)

## Problem
In dev, React logs `Warning: Extra attributes from the server: style` on most app pages: Harvest, Catalog, Studio, Cleaner and (in the latest run) Admin. A hydration mismatch can make React drop server HTML and re-render on the client, and the console noise hides real errors during verification.

Captured stack (verify run `harvest-photo-drop`, 2026-12-13):
```
Warning: Extra attributes from the server: style
  at textarea
  at section
  at div
  at div
  at HarvestClientView (src/app/(app)/harvest/harvest-client.tsx:36)
```
Neither textarea in `harvest-client.tsx` (`:331`, `:644`) sets `style`. So something adds a `style` attribute after the server HTML loads and before React hydrates. `<html>` already has `suppressHydrationWarning` (`src/app/layout.tsx:20`) and is not the element here.

Not yet known: whether this happens in a normal browser or only under Playwright Chromium (the verify harness adds a light-theme init script and records video).

## What to do
1. Reproduce in plain Chrome with no extensions: `pnpm dev`, then open `/harvest` and check the console. Then reproduce through the harness: `node .claude/skills/verify-etsy-studio/scripts/drive.mjs harvest-photo-drop`, and read `problems` in `result.json`.
2. Find what writes `style`. In the browser, compare the server HTML (view-source) with the DOM before hydration, for example with a `MutationObserver` registered in an early `<head>` script. Suspects:
   - a global script or CSS-in-JS that touches form fields
   - an auto-resize helper
   - something in `src/app/(app)/layout.tsx`
   - the harness init script
3. Fix the root cause. Use `suppressHydrationWarning` only if the attribute comes from outside the app (harness or browser). In that case, document it in the verify skill's Gotchas instead of changing app code.

## Acceptance Criteria
- Cause named in a comment on this ticket.
- `harvest-photo-drop`, `catalog-details-and-trash`, `studio-copywriter-queue`, `scrubber` and `admin-credit-grant` journeys report no `Extra attributes from the server` entries in `result.json` `problems`.
- If harness-only: the harness is fixed, or the Gotcha documents it and the journeys filter that exact message.

## Resolution
- **Cause: the verify harness, not the app.** Playwright's `page.screenshot` hides the text cursor by default. It writes `caret-color: transparent` as an inline style on every `input` and `textarea`. A shot taken before React hydrated made React report a mismatch.
- Proof on `/harvest`, `/catalog` and `/scrubber`: no warning without an early screenshot, none with `caret: "initial"`, a warning with the default. A `MutationObserver` recorded the inline style writes.
- Fix: `shot()` in `drive.mjs` passes `caret: "initial"`. No app code changed. The five journeys above, plus `sheets-approved-resync` and `studio-approve-price`, report no hydration messages.
