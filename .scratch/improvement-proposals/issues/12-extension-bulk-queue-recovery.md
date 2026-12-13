# 12: Recover the extension's bulk harvest queue after it stalls

**Parent Spec:** [Improvement Proposals](../proposals.md) (P24)
**Blocked by:** none
**Status:** `resolved`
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

## Comments
**What changed** (`extension/background.js`)
- Every item status change goes through `setItemStatus`, which stamps `item.updatedAt`. New items get `updatedAt` on enqueue.
- Pure `resetStalledItems(items, now)`: an item in `opening_tab` / `scraping` / `uploading` for more than 3 min goes back to `queued` with `attempts + 1`; the 3rd stall marks it `failed` with "Stalled 3 times". It returns a new array and does not mutate its input.
- `recoverStalledItems` runs at the top of the queue runner (which is guarded by `isProcessingQueue`, so anything mid-flight there was left by a stopped worker). It saves the reset items and closes their orphan tabs.
- Scheduling: Chrome clamps alarms to 30 s, so the 1.5 s gap between items stays a `setTimeout`. A periodic `bulk-queue-tick` alarm (every 0.5 min) is the watchdog. It is created while the queue runs and cleared when the queue completes, pauses or goes idle. `chrome.alarms.onAlarm`, `runtime.onStartup` and `runtime.onInstalled` all call the runner, which recovers stalled items and resumes a running queue.
- The queue is not marked `completed` while orphan items are still mid-flight, so the watchdog comes back for them.
- "Retry failed" also clears `attempts`.
- Version bump to 2.3.0, as in 9345c4f: `extension/manifest.json`, `BRIDGE_VERSION` in `extension/studio-bridge.js` (it was still 2.1.0), and the fallback in `src/app/api/extension/download/route.ts`.

**Verification**
- `tests/unit/extension-queue-recovery.test.ts` (red first) loads `background.js` in a `vm` context. It covers the reset rule (4 min goes back to queued with attempts + 1, 1 min stays as is, the 3rd stall fails, no mutation) and the alarm path: a running queue with a stalled item is picked up again and its orphan tab is closed, and the watchdog is cleared when the queue is not running.
- `extension:check`, `studio-bridge-contract` and `extension-download-route` tests pass.
- Not checked in a real browser: the manual acceptance (stop the service worker in `chrome://extensions` mid-run).
- Not fixed, already there before this ticket: the runner saves its in-memory queue copy at the end of each item. A pause or new URLs sent during an item can be overwritten.
