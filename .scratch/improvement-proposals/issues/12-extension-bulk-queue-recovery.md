# 12: Recover the extension's bulk harvest queue after it stalls

**Parent Spec:** [Improvement Proposals](../proposals.md) (P24)
**Blocked by:** none
**Status:** `ready-for-agent`
**Estimated Effort:** Medium

## Problem
The bulk harvest queue in `extension/background.js` can stop halfway, for example at item 7 of 40, and never resume:
- The next item is picked only when `status === "queued"` (`:362`).
- An item left mid-flight (`opening_tab` `:372`, `scraping` `:403`, `uploading` `:409`) is never picked up again.
- "Retry failed" only resets `failed` items.
- The next step is scheduled with `setTimeout` (`:443`). Chrome may stop an MV3 service worker at any time, and the timer dies with it. `manifest.json` already asks for the `alarms` permission, but nothing uses `chrome.alarms`.

## What to do
1. Give every status change a timestamp (`item.updatedAt = Date.now()`).
2. On service-worker start (`chrome.runtime.onStartup`, `onInstalled`, and at the top of the queue runner), reset items stuck in `opening_tab`, `scraping` or `uploading` for more than 3 minutes back to `queued`. Count the attempt, and after 3 attempts mark the item `failed` with the message "Stalled 3 times".
3. Replace the `setTimeout` scheduling with `chrome.alarms.create("bulk-queue-tick", { when: Date.now() + delay })`. Handle it in `chrome.alarms.onAlarm`. Keep the same delay between items. Note: Chrome may clamp alarms to 30 s minimum; if so, keep `setTimeout` for the short gap and use the alarm only as a watchdog that resumes a running queue.
4. Bump `manifest.json` `version` (currently `2.2.0`) and the bridge version the app checks, following how earlier extension changes did it (see `MEMORY.md`).
5. `pnpm extension:check` must pass.

## Files
- `extension/background.js`
- `extension/manifest.json`

## Test first
The queue logic lives in the service worker, so pull the reset rule into a pure function, for example `resetStalledItems(items, now)`. Unit-test it under `tests/unit/` if the file can be imported; otherwise copy it into a small module the background script loads:
- an item in `scraping` for 4 min becomes `queued` with `attempts + 1`
- an item for 1 min stays as is
- a 3rd stall becomes `failed`

## Acceptance Criteria
- Start a 5-item bulk harvest, then stop the service worker in `chrome://extensions` mid-run. The queue resumes by itself and finishes.
- No item is left in a mid-flight status for more than about 4 minutes.
