# 02: Add baseline security headers

**Parent Spec:** [Improvement Proposals](../proposals.md) (P26)
**Blocked by:** none
**Status:** `ready-for-agent`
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
