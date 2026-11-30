# 08: Require workspace auth on the storage route

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 06
**Status:** `resolved`
**Audit ref:** H4
**Estimated Effort:** Low

## Problem
`GET /api/storage/[...key]` has no authentication. The middleware skips `/api/`, and the route serves any key from local disk or, in production, proxies the private R2 bucket. Anyone with a key (they appear in page HTML, exports and logs) can read any workspace's raw supplier photos and generated scenes. The R2 bucket was set up private on purpose (fullstack-cloud-launch ticket 01), so this route is the only gate.

## What to do
1. Require a session via `getApiAuthContext(request)`.
2. Only serve keys that start with `workspaces/<ctx.workspaceId>/`. Anything else → 404 (not 403, so key existence is not revealed).
3. Keep `Cache-Control: private, max-age=86400`; add `Vary: Cookie`.
4. All in-app image URLs are same-origin `<img src="/api/storage/...">`, so cookies are sent automatically. Confirm nothing outside the browser app (extension popup, Google Sheets template, listing pack) loads these URLs; if something does, give it a short-lived signed URL instead.
5. If `R2_PUBLIC_BASE_URL` is set, the bucket is public and this route is bypassed. Document in `.env.example` that it must stay unset in production.

## Files
- `src/app/api/storage/[...key]/route.ts`
- `tests/unit/storage-route.test.ts`
- `.env.example`

## Test first
- Unit: no session → 401; session for workspace A requesting `workspaces/B/...` → 404; own key → 200.

## Acceptance Criteria
- A signed-out request and a cross-workspace request both fail.
- Studio, Catalog and scraped-details images still load for the owner.

## Comments
- 2026-11-30: `GET /api/storage/[...key]` now calls `getApiAuthContext` (errors via `toHttpError`, so signed-out is 401) and serves only keys under `workspaces/<ctx.workspaceId>/`; anything else is 404. Added `Vary: Cookie`; `Cache-Control` unchanged. `.env.example` documents that `R2_PUBLIC_BASE_URL` must stay unset in production.
- Consumers checked: every `/api/storage/...` URL is a same-origin `<img>` in the app (Studio, Catalog, scraped-details, scene pane). The listing pack embeds image bytes server-side, and the extension popup and Sheets export don't load storage URLs, so no signed URLs were needed. All key builders (`ingest-service.ts`, `scene-generation-service.ts`, `scene-prompt-service.ts`) already write under `workspaces/<ws>/`.
