# 09: Replace native confirm() and alert() with the app's dialog and toasts

**Parent Spec:** [Improvement Proposals](../proposals.md) (P13)
**Blocked by:** none
**Status:** `ready-for-agent`
**Estimated Effort:** Low
**Conflict note:** touches `copywriter-pane.tsx`; do not build in parallel with 04, 08, 10.

## Problem
Five places still use the browser's native boxes. They ignore dark mode and keyboard focus rules, block the page, and break Playwright runs unless handled:
- `src/app/(app)/settings/settings-client.tsx:171`: `window.confirm` on "Revoke worker token"
- `src/components/studio/copywriter-pane.tsx:291`: `window.confirm`
- `src/components/studio/scene-studio-pane.tsx:729`: `confirm` on "Discard this scene variant?"
- `src/components/studio/scene-studio-pane.tsx:722`, `:748`: `alert` on errors

Catalog already uses `<ConfirmDialog />` for destructive actions.

## What to do
1. Confirms: use `<ConfirmDialog />` with the same wording. Destructive tone for revoke and discard. Keep the current flow: the action runs only after Confirm.
2. Alerts: use the existing toast (`showToast({ tone: "error", title, ... })`).
3. Read `copywriter-pane.tsx:291` first to see what it confirms, and keep its text.
4. Add a guard test so this does not come back: a unit test that scans `src/**/*.tsx` for `window.confirm(`, ` confirm(`, `alert(` and fails on a hit. Follow the scanning pattern of `tests/unit/ui-color-guard.test.ts`.

## Files
- `src/app/(app)/settings/settings-client.tsx`
- `src/components/studio/copywriter-pane.tsx`
- `src/components/studio/scene-studio-pane.tsx`
- new `tests/unit/no-native-dialogs.test.ts`

## Test first
- The guard test fails on the current code (5 hits), then passes.

## Acceptance Criteria
- Revoke token, discard scene and the copywriter confirm all open the app's dialog. Cancel does nothing; Confirm acts.
- Scene errors appear as error toasts.
