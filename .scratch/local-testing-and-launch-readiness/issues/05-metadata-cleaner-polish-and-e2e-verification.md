# 05: Image Metadata Cleaner Bugfix & End-to-End Smoke Verification

**Parent Spec:** [Local Testing & Launch Readiness Spec](./spec.md)
**Status:** `ready-for-agent`
**Model Hint:** `flash`

## What to build / verify
1. **Fix Zero-Metadata Display Bug (`src/app/(app)/scrubber/page.tsx`)**:
   - Replace `file.audit.before_metadata_bytes || 2400` on line 348 with `file.audit.before_metadata_bytes ?? 0` so already-clean images accurately show `0 B` instead of `2.3 KB`.
2. **End-to-End Smoke Verification (against live Next.js + Local Supabase)**:
   - Verify `/scrubber` uploads PNG/JPEG/WebP, strips EXIF/XMP/IPTC/C2PA chunks, opens Forensics Audit Modal, and downloads `.zip`.
   - Verify `/catalog` and `/harvest` manual upload -> `/studio/[productId]` image rendering via `/api/storage/[...key]`.
   - Verify `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` all pass with zero errors/warnings.

## Acceptance Criteria
- [ ] `/scrubber` displays `0 B` accurately when an uploaded image has 0 metadata bytes.
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` all pass cleanly.
