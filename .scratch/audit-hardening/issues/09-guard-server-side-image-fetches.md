# 09: Guard server-side supplier image fetches

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `ready-for-agent`
**Audit ref:** H5
**Estimated Effort:** Low

## Problem
`fetchImageBuffer` (`src/lib/image-fetch.ts`) fetches `product_images.remote_url` with no host check, no timeout, no size cap, and follows redirects. Members can write any `remote_url` (RLS allows direct inserts via the anon key), so the server can be pointed at internal hosts or a multi-GB file during contact-sheet, scene and export builds. A slow host also holds the function until the platform timeout.

Related: `r2_key` on `product_images` is also member-writable, so a member can point a row at another workspace's object key and have the server read it.

## What to do
1. Allowlist hosts for `remote_cdn`: `*.alicdn.com`, `*.aliexpress-media.com`, `*.aliexpress.com`, `*.aliexpress.us` (same list as the extension manifest). Others → `UnsupportedImageSourceError`.
2. `https:` only, `redirect: "manual"`; follow at most 2 redirects and re-check the host each time.
3. `signal: AbortSignal.timeout(15_000)`.
4. Stream the body and abort past 15 MB (check `Content-Length` first).
5. Require `content-type` to start with `image/`.
6. For `storage_kind = 'r2'`, require the key to start with `workspaces/<workspaceId>/` of the row being processed (pass `workspaceId` into `fetchImageBuffer`).
7. Validate URLs at ingest (`ingest-service.ts`) with the same allowlist so bad rows never get created through the app.

## Files
- `src/lib/image-fetch.ts` and its callers (`evidence-sheet.ts`, `scene-generation-service.ts`, `scene-prompt-service.ts`, `listing-pack-export-service.ts`, `copywriting-service.ts`)
- `src/services/ingest-service.ts`
- `tests/unit/image-fetch.test.ts`

## Test first
- Unit: `http://169.254.169.254/` → rejected; allowlisted host redirecting to `localhost` → rejected; 20 MB body → aborted; foreign `r2_key` → rejected.

## Acceptance Criteria
- The server only fetches images from supplier CDNs or the workspace's own storage prefix, within 15 s and 15 MB.
