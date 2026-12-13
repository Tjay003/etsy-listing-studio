# 09: Replace native confirm() and alert() with the app's dialog and toasts

**Parent Spec:** [Improvement Proposals](../proposals.md) (P13)
**Blocked by:** none
**Status:** `resolved`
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

## Comments
- All three confirms now open `<ConfirmDialog />` with `tone="danger"` and keep their original wording. The action runs only from Confirm; Cancel, Escape and a backdrop click only close the dialog.
  - Settings: "Revoke worker token?" (confirm label "Revoke"). It uses `revokeTargetId` state.
  - Copywriter pane (`:291` was the **Reset versions** confirm): "Reset versions?" with the same body text. It uses `confirmResetOpen` state, and `pending={isResetting}` keeps the dialog open while the reset runs, like Catalog's reset.
  - Scene studio: "Discard scene variant?" (confirm label "Discard"). It uses `discardTargetId` state.
- Scene errors (`Approval update failed`, `Failed to discard variant`) now show as `showToast({ tone: "error", title, detail })` toasts.
- The toast was local to `catalog-client.tsx`. I moved `CatalogActivityToast`, `CatalogToastState` and its show/auto-dismiss logic, unchanged, into `src/components/activity-toast.tsx`, with a new `useActivityToast()` hook. Catalog and the scene pane both use it now. `tests/unit/batch-queue-modal.test.ts` now imports the toast from its new path.
- Guard: `tests/unit/no-native-dialogs.test.ts` scans `src/**/*.tsx` the same way `ui-color-guard.test.ts` does. It failed first with exactly the 5 hits and passes now. A second case checks that look-alikes (`onConfirm`, `setConfirmState`, `role="alert"`) are not flagged.
- Files: `src/components/activity-toast.tsx` (new), `src/app/(app)/catalog/catalog-client.tsx`, `src/app/(app)/settings/settings-client.tsx`, `src/components/studio/copywriter-pane.tsx`, `src/components/studio/scene-studio-pane.tsx`, `tests/unit/no-native-dialogs.test.ts` (new), `tests/unit/batch-queue-modal.test.ts`.
- Verified: `pnpm typecheck` is clean and `pnpm lint` shows no new warnings. The guard, batch-queue-modal, confirm-dialog and ui-color-guard tests pass, and the pre-commit hook ran the full unit suite. I found no e2e spec that handled these native dialogs. I did not click through them in a browser (no dev server or Playwright, because of the memory limit).
