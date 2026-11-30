# 10: Require auth and limits on the Cleaner API

**Parent Spec:** [Audit Hardening](../spec.md)
**Status:** `resolved`
**Blocked by:** 07
**Audit ref:** H6
**Estimated Effort:** Low

## Problem
`POST /api/scrubber` is public (the middleware skips `/api/`) and runs `sharp` on any number of files of any size. Anyone on the internet can use it as a free image processor and burn function time. `sharp` is called without `limitInputPixels`, so a small decompression-bomb PNG can exhaust memory.

## What to do
1. Require a session via `getApiAuthContext(request)` (401 otherwise).
2. With ticket 07: exactly one file per request, ≤ 4 MB, MIME in `image/jpeg|png|webp|avif|gif|heic`.
3. Pass `limitInputPixels: 40_000_000` (and `failOn: "error"`) to every `sharp()` call in `src/services/image-metadata-scrubber.ts`.
4. Simple per-workspace rate limit: 60 files per minute (in-memory map is acceptable for now; note it resets per instance).

## Files
- `src/app/api/scrubber/route.ts`
- `src/services/image-metadata-scrubber.ts`
- `tests/integration/scrubber-api.test.ts`

## Test first
- Unit: no session → 401; 50,000 × 50,000 PNG header → 422, process stays up.

## Acceptance Criteria
- The Cleaner works for signed-in users and rejects everyone else.
- Oversized or decompression-bomb images fail fast with 422.

## Comments
- `POST /api/scrubber` now calls `getApiAuthContext(request)` first (401 without a session), then a per-Workspace limiter (`src/lib/rate-limit.ts`, 60 files/min, in-memory per instance, 429 with `Retry-After: 60`). Limit is checked before the body is parsed, so rejected files count too.
- Exactly one file (400 otherwise), at most 4 MB and MIME in jpeg/png/webp/avif/gif/heic (422 via `ValidationError`).
- `image-metadata-scrubber.ts`: every `sharp()` call gets `{ limitInputPixels: 40_000_000, failOn: "error" }`; a decode failure in `sanitizeImageBuffer` becomes a `ValidationError` (422, "larger than 40 megapixels" or "could not be decoded"). Side effect: scene uploads with undecodable images now return 422 instead of 500.
- Tests in `tests/integration/scrubber-api.test.ts` mock `getApiAuthContext`; the 50,000 x 50,000 PNG header test asserts 422 and a following request still succeeds.
