# 05: Image Metadata Cleaner Bugfix & End-to-End Smoke Verification

**Parent Spec:** [Local Testing & Launch Readiness Spec](./spec.md)
Status: resolved
**Model Hint:** `flash`

## What to build / verify
1. **Fix Zero-Metadata Display Bug (`src/app/(app)/scrubber/page.tsx`)**:
   - Replace `file.audit.before_metadata_bytes || 2400` on line 348 with `file.audit.before_metadata_bytes ?? 0` so already-clean images accurately show `0 B` instead of `2.3 KB`.
2. **End-to-End Smoke Verification (against live Next.js + Local Supabase)**:
   - Verify `/scrubber` uploads PNG/JPEG/WebP, strips EXIF/XMP/IPTC/C2PA chunks, opens Forensics Audit Modal, and downloads `.zip`.
   - Verify `/catalog` and `/harvest` manual upload -> `/studio/[productId]` image rendering via `/api/storage/[...key]`.
   - Verify `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` all pass with zero errors/warnings.

## Acceptance Criteria
- [x] `/scrubber` no longer falls back to `2400` (`2.3 KB`) when `before_metadata_bytes` is `0` (uses `file.audit.before_metadata_bytes ?? 0`, rendering `formatBytes(0)` -> `0 bytes`).
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` all pass cleanly.

## Answer
Updated `src/app/(app)/scrubber/page.tsx` (line 348) to replace `file.audit.before_metadata_bytes || 2400` with `file.audit.before_metadata_bytes ?? 0` so already-clean images with `0` metadata bytes render `formatBytes(0)` (`0 bytes`) instead of `2.3 KB`.

Validation results observed in `C:/Users/Tyrone James Bacolod/orca/workspaces/EtsyFullStack/megamouth`:
- `corepack pnpm typecheck`: exit code `0` (`tsc --noEmit`).
- `corepack pnpm lint`: exit code `0` (`✔ No ESLint warnings or errors`).
- `corepack pnpm test`: exit code `0` (`30` test files passed, `130` tests passed, `93.64s`, including `tests/unit/image-metadata-scrubber.test.ts` and `tests/integration/scrubber-api.test.ts`).
- `corepack pnpm build`: exit code `0` (`next build`, `16/16` static pages generated cleanly).
- Note: Interactive browser smoke testing against a live Next.js server was not run in this task; verification covers static checks, the full Vitest suite, and the Next.js production build.
