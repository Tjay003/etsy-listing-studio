# 11: Lock down the extension session route and bridge

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Audit ref:** M10, M11
**Estimated Effort:** Low

## Problem
- `GET /api/extension/session` returns the Supabase access and refresh tokens with `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Credentials: true`. Browsers refuse that combination today, so no other site can read it, but a one-line change (reflecting the origin) would hand every visited site the user's session. The extension does not need CORS: `studio-bridge.js` calls it same-origin.
- The route and `src/middleware.ts` use `auth.getSession()`, which reads the cookie without verifying it with Supabase. Supabase recommends `getUser()` server-side.
- `studio-bridge.js` is injected on every `http://localhost:*` and `http://127.0.0.1:*` page. Any local dev server page can post `STUDIO_HARVEST_BULK` to drive the Bulk Harvest Queue, and its own `/api/extension/session` response is stored as the session (with `studioUrl` = that origin), so scraped data is then sent there.

## What to do
1. Remove all CORS headers and the `OPTIONS` handler from `api/extension/session/route.ts`. Add `Cache-Control: no-store`.
2. Use `getUser()` in that route; keep `getSession()` only to read the token after `getUser()` succeeds. In the middleware, switch the gate to `getUser()` (or `getClaims()` if the installed `@supabase/ssr` supports it).
3. Manifest: narrow localhost matches to the Studio dev port (`http://localhost:3000/*`, `http://127.0.0.1:3000/*`).
4. `background.js`: accept `STUDIO_AUTH_SYNC` only when `sender.origin` is in an allowlist (production URL + the dev port), and ignore any `studioUrl` that is not.
5. Bump the extension version and note the change in the setup modal.

## Files
- `src/app/api/extension/session/route.ts`, `src/middleware.ts`
- `extension/manifest.json`, `extension/background.js`, `extension/studio-bridge.js`
- `tests/unit/studio-bridge-contract.test.ts`

## Test first
- Unit: session route response has no `Access-Control-*` headers.
- Unit: background rejects `STUDIO_AUTH_SYNC` from `http://localhost:5173`.

## Acceptance Criteria
- Session tokens are only readable same-origin.
- The extension only syncs sessions from the Studio's own origins.

## Comments
- 2026-11-30: `api/extension/session/route.ts` no longer sends CORS headers or exports `OPTIONS`, and every response is `Cache-Control: no-store`. It verifies with `getUser()` first and reads tokens from `getSession()` only when that session's user matches. The middleware gate now uses `getClaims()`, which `@supabase/ssr` 0.12 / auth-js 2.119 supports and which also refreshes the session.
- Manifest 2.0.0 → 2.1.0: localhost entries narrowed to `:3000` in the studio-bridge `matches`, and also in `host_permissions` and `externally_connectable` (going beyond the ticket, for consistency). `background.js` accepts `STUDIO_AUTH_SYNC` only from `STUDIO_ORIGINS` (prod + `localhost:3000` + `127.0.0.1:3000`) via `sender.origin`. A non-allowlisted `studioUrl` is replaced with the sender's origin. API calls go through `getStudioUrl()`, which also ignores a bad `studioUrl` left in storage by an older version. Bridge PONG reports `BRIDGE_VERSION` 2.1.0, and the setup modal's troubleshooting list has a "New in v2.1.0" note.
- Tests: `tests/unit/extension-session-route.test.ts` (new) and background and manifest cases in `tests/unit/studio-bridge-contract.test.ts`.
