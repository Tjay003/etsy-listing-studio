# 03: Wire AliExpress Bulk Harvest Queue, Local Storage & Navigation Fixes

**Parent Spec:** [Local Testing & Launch Readiness Spec](./spec.md)
**Status:** `resolved`
**Model Hint:** `inherit` (touches Chrome extension bridge + React state + Next.js storage route)

## What to build
1. **Extension Bridge <-> Web App Bulk Harvest (`extension/studio-bridge.js` & `src/app/(app)/harvest/harvest-client.tsx`)**:
   - Remove the 5 hardcoded mock `queueItems` in `harvest-client.tsx`; start empty and hydrate live state from the Chrome Extension.
   - Update `extension/studio-bridge.js` to relay `window.postMessage` events (`STUDIO_HARVEST_BULK`, `STUDIO_QUEUE_PAUSE`, `STUDIO_QUEUE_RESUME`, `STUDIO_QUEUE_RETRY`, `STUDIO_QUEUE_CLEAR`, `STUDIO_QUEUE_GET_STATE`) to `chrome.runtime.sendMessage` (`ENQUEUE_BULK_URLS`, `PAUSE_QUEUE`, `RESUME_QUEUE`, `RETRY_FAILED_QUEUE`, `CLEAR_QUEUE`, `GET_QUEUE_STATE`) and post `STUDIO_QUEUE_STATE` updates back to `window`.
   - Update `extension/background.js` so `ENQUEUE_BULK_URLS` supports `{ autoQueueCopy?: boolean }` and calls `POST /api/workspaces/:id/jobs` (`kind: "copywriting.create"`) after ingest when `autoQueueCopy` is enabled.
   - Fix `src/app/(app)/_components/extension-status-dot.tsx` so `isConnected` starts `false` and only turns `true` when `data-etsy-extension-connected="true"` or `ETSY_EXTENSION_PONG` is received.
2. **Local Disk Storage Fallback & `/api/storage/[...key]` Route**:
   - Add `LocalDiskStorageService` (storing under `.scratch/local-storage/`) in `src/services/storage-service.ts` as the dev/local fallback when R2 env vars are missing (keeping `MemoryStorageService` when `NODE_ENV === "test"`).
   - Create `src/app/api/storage/[...key]/route.ts` to serve stored images with `Content-Type` headers (blocking path traversal `..`).
3. **Navigation Fix**:
   - Fix `<Link href="/products">` -> `<Link href="/catalog">` in `src/app/(app)/layout.tsx`.

## Acceptance Criteria
- [ ] Pasting AliExpress URLs in `/harvest` and clicking `Start harvest` sends them to the loaded Chrome extension, opens background tabs, scrapes DOM + `desc.htm`, ingests into Supabase, and updates the live queue UI in real time.
- [ ] Pause, Resume, Retry Failed, and Clear buttons in `/harvest` control the real extension queue.
- [ ] Manual photo uploads in `/harvest` render properly in `/catalog` and `/studio/[productId]` via `/api/storage/[...key]` even without Cloudflare R2 credentials.
- [ ] Unit tests cover `LocalDiskStorageService`, `/api/storage/[...key]`, and the queue message bridge contract.


## Answer

Bridge relays all six STUDIO_* messages to the extension and posts STUDIO_QUEUE_STATE (also on storage changes); background supports autoQueueCopy (per-item, posts copywriting.create job after ingest) and guards against concurrent queue runs; harvest-client starts empty and drives Pause/Resume/Retry/Clear live (contract in src/lib/harvest-queue-bridge.ts). Status dot starts disconnected; nav link fixed to /catalog. LocalDiskStorageService (.scratch/local-storage, gitignored) is the non-test fallback; /api/storage/[...key] serves files and blocks traversal. Tests: tests/unit/{local-disk-storage,storage-route,studio-bridge-contract}.test.ts.
