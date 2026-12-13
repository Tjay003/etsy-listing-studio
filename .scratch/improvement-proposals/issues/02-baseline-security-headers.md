# 02: Add baseline security headers

**Parent Spec:** [Improvement Proposals](../proposals.md) (P26)
**Blocked by:** none
**Status:** `resolved`
**Estimated Effort:** Low

## Problem
`next.config.mjs` sets no response headers, and there is no `vercel.json`. Two consequences:
- Another site can load `/admin` in an iframe and trick a Platform Admin into clicking a credit-grant button (clickjacking).
- `/api/storage/[...key]` serves user-uploaded files without `X-Content-Type-Options: nosniff`, so a browser may guess a different content type.

## What to do
1. Add `async headers()` to `next.config.mjs` for `source: "/:path*"` with:
   - `X-Frame-Options: DENY`
   - `Content-Security-Policy: frame-ancestors 'none'` (this header only; no full CSP yet)
   - `X-Content-Type-Options: nosniff`
   - `Referrer-Policy: strict-origin-when-cross-origin`
   - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
2. Do not add a full Content-Security-Policy in this ticket. It needs care (Discord avatars, R2 and CDN images, inline styles) and a report-only rollout first. Record that as a follow-up in this file's Comments.
3. Check the Chrome extension still works: `extension/studio-bridge.js` runs as a content script on the Studio origin, so headers should not affect it, but confirm sign-in sync once.

## Files
- `next.config.mjs`

## Test first
- Unit: import `next.config.mjs`, call `headers()`, and assert the five headers on `/:path*`.

## Acceptance Criteria
- `curl -I http://localhost:3000/sign-in` shows all five headers.
- Signing in and the extension bridge still work locally.

## Comments
- `next.config.mjs`: added `async headers()` returning the five headers for `source: "/:path*"` (`X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`).
- DENY is safe: a grep of `src/` and `extension/` found no iframe that loads an app page. The extension reaches the Studio through the `studio-bridge.js` content script and `externally_connectable` messaging; its popup and side panel are extension pages that call the API, not frames of the app. The only iframe reference (`extension/content.js`) reads AliExpress's own description frame.
- New `tests/unit/security-headers.test.ts` imports `next.config.mjs`, calls `headers()` and asserts the five headers on `/:path*`. Red before the change (`headers` undefined), green after. `pnpm typecheck` clean.
- Not verified here: `curl -I http://localhost:3000/sign-in` and the extension sign-in sync (no dev server in this lane). Run both once before deploy.
- Follow-up: a full Content-Security-Policy (script/style/img/connect sources for Discord avatars, R2 and CDN images, inline styles) should ship first as `Content-Security-Policy-Report-Only`, then be enforced. Not done in this ticket.
