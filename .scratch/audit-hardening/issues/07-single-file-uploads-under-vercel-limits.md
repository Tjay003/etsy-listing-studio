# 07: One-file-per-request uploads under Vercel limits

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 06
**Status:** `resolved`
**Audit ref:** H3
**Estimated Effort:** Medium

## Problem
Vercel Functions cap request and response bodies at 4.5 MB. Three flows send every file in one multipart request:
- Raw photo drop on Harvest (`harvest-client.tsx:145` → `products/upload`)
- Scene drop-back in the Studio (`scene-studio-pane.tsx:449` → `scenes/batch-upload`)
- The Cleaner (`scrubber/page.tsx:56` → `/api/scrubber`), which also returns every cleaned image base64-encoded inside the JSON response

On production, 2–3 real photos fail with HTTP 413 and the client shows a JSON parse error ("Unexpected token…") because the 413 body is not JSON.

## What to do
1. **Harvest raw upload:** create the Source Product with the first file, then add remaining images one request each to a new `POST .../products/[productId]/images` route. Show per-file progress.
2. **Scene drop-back:** call `scenes/batch-upload` once per file (2 in parallel), merge results as they arrive.
3. **Cleaner:** one file per request. The route returns the cleaned image as a binary body (`Content-Type` of the output) with the audit in an `X-Scrub-Audit` header (compact JSON, chunk list capped at 4 KB). The client builds object URLs and the ZIP with JSZip in the browser.
4. Client-side guard on all three: reject files over 4 MB with "This file is over 4 MB. Resize it or use a smaller export." before sending.
5. Every `fetch` that calls `res.json()` must handle non-JSON error bodies (`res.ok` check, then `res.text()` fallback).
6. Follow-up (separate ticket, not here): presigned direct-to-R2 uploads to remove the 4 MB ceiling.

## Files
- `src/app/(app)/harvest/harvest-client.tsx`, `src/app/api/workspaces/[workspaceId]/products/upload/route.ts`, new `products/[productId]/images/route.ts`
- `src/components/studio/scene-studio-pane.tsx`
- `src/app/(app)/scrubber/page.tsx`, `src/app/api/scrubber/route.ts`
- `src/services/ingest-service.ts`

## Test first
- Unit: Cleaner route returns binary + parseable `X-Scrub-Audit` for one PNG.
- Unit: client helper splits 6 files into 6 requests.

## Acceptance Criteria
- On the Vercel deployment, a 6-photo raw upload (each ≤ 4 MB), a 4-scene drop-back and a 5-image Cleaner run all succeed.
- Oversized files get the clear message, not a parse error.

## Comments
- Shared client helper `src/lib/single-file-upload.ts`: `uploadFilesOneByOne` (bounded concurrency, per-file results), 4 MB guard + agreed message, `readJsonOrThrow` / `errorMessageOf` for non-JSON error bodies (413 maps to the oversize message).
- Harvest: product created with the first photo via `products/upload`, the rest go to new `POST products/[productId]/images` (`addManualProductImage` in `ingest-service.ts`, explicit `sortIndex`, `setAsReference` for the chosen reference). Button shows "Uploading n of N photos"; partial failures are listed and the product is kept.
- Scene drop-back: one `scenes/batch-upload` call per file, 2 in parallel, grid merges as each lands. Remaining `res.json()` error paths in `scene-studio-pane.tsx` also switched to the non-JSON-safe helpers.
- Cleaner: route takes exactly one file and returns the binary image with `X-Scrub-Audit` (ASCII-escaped compact JSON, trimmed to 4 KB). Server-side `?download=zip` removed; the page zips blobs with JSZip in the browser.
- Deviation: `products/upload` still accepts several files (back-compat); the client sends one. Vercel acceptance run not done here (needs a deploy).

## Review fixes (tickets 07–20)

- `products/[productId]/images` and `products/upload` now cap each photo at 4 MB server-side and take the type from the file's bytes (`src/lib/uploaded-image.ts`: JPEG, PNG, WebP, AVIF, GIF, HEIC). The sniffed type is stored, never `file.type`. Anything else gets a 422.
- `/api/storage/[...key]` sends `X-Content-Type-Options: nosniff`. Stored types that are not images are served as `application/octet-stream` with `Content-Disposition: attachment`.
- Storage auth is now a cheap `getClaims()` check (`getVerifiedSessionClient`) plus `is_workspace_member` for the workspace named in the key, so a member of several workspaces can read files from all of them.
- The scrubber route imports `MAX_UPLOAD_BYTES` and `OVERSIZE_UPLOAD_MESSAGE` from `single-file-upload.ts`.
