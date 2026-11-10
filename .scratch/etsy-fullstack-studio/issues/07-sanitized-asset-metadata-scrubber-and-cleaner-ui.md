# 07: Sanitized Asset Metadata Scrubber (`sharp` 0-EXIF / 0-C2PA) & Standalone Cleaner UI

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** The deterministic image metadata sanitization engine (`sanitizeImageBuffer`) that inspects incoming PNG, JPEG, and WebP buffers for AI provenance and container metadata (`EXIF`, `XMP` `trainedAlgorithmicMedia`, `IPTC`, `ICC`, PNG `caBX`/`tEXt`/`iTXt`/`zTXt`/`eXIf` chunks, and JPEG/WebP `APP11` `C2PA/JUMBF` boxes), decodes images to raw uncompressed sRGB pixel buffers via `sharp`, and re-encodes 100% clean **`Sanitized Assets`** with a verified before/after forensics audit—exposed both as a reusable core pipeline module and as the standalone **Quick Metadata Cleaner** UI tab where Operators can drag-and-drop external images and download a clean ZIP bundle.

**Blocked by:** [06: Multi-Tenant Foundation — Supabase Auth, Workspaces, Shop Profiles & Credit Wallet](./06-multi-tenant-auth-workspaces-and-credit-wallet.md)

**Status:** resolved

- [x] `sanitizeImageBuffer` decodes input JPEG, PNG, and WebP images to raw uncompressed sRGB pixel bytes (`sharp(buf).rotate().toColorspace('srgb').raw().toBuffer()`) and re-encodes a brand-new container without `.withMetadata()`, preserving pixel dimensions and visual orientation.
- [x] The scrubber returns a structured `scrub_audit` summary detailing detected incoming metadata markers (`EXIF`, `XMP`, `IPTC`, `C2PA/JUMBF` `APP11`/`caBX`, PNG text chunks, bytes stripped) and verifies `clean_verified: true` (`0` metadata chunks remaining) on the output buffer.
- [x] In the **Quick Metadata Cleaner** UI tab, an Operator can drag and drop one or more PNG/JPEG/WebP files, view the per-image **Before vs. After Forensics Audit** (`🛡️ Clean: 0 EXIF / 0 C2PA`), and download individual `Sanitized Assets` or a batch `.zip` archive.
- [x] Automated tests inject synthetic JPEG, PNG, and WebP buffers containing `EXIF`, `XMP` (`trainedAlgorithmicMedia`), PNG `tEXt`/`iTXt`/`caBX`, and JPEG `APP11` (`0xFFEB` JUMBF/C2PA) segments and verify that 100% of metadata segments are stripped while image dimensions remain intact.

## Answer

Implemented on branch `subagent-Ticket-07-Implementer-self-ec3f52f9`.

- **Deterministic Image Metadata Scrubber (`src/services/image-metadata-scrubber.ts`)**:
  - `inspectImageMetadata`: Structural parser for JPEG segments (APP11 C2PA 0xFFEB, APP1 EXIF & XMP `trainedAlgorithmicMedia`, APP13 IPTC, APP2 ICC), PNG chunks (`caBX`, `iTXt`, `tEXt`, `zTXt`, `eXIf`, `iCCP`), and WebP RIFF chunks (`C2PA`, `EXIF`, `XMP `, `ICCP`).
  - `sanitizeImageBuffer`: Auto-orients via `.rotate()`, decodes to raw uncompressed sRGB pixel bytes via `.toColorspace('srgb').raw().toBuffer()`, re-encodes a brand new container (`jpeg` q95 mozjpeg, `png`, `webp`) without `.withMetadata()`, and performs forensic verification on the output buffer.
  - `assertZeroMetadataAndC2PA`: Verifies `sharp.metadata()` has no `exif`, `xmp`, `iptc`, `icc` and binary containers have zero forbidden provenance strings (`c2pa`, `caBX`, `jumb`, `JUMBF`, `trainedAlgorithmicMedia`, `OpenAI`, `DALL-E`, `Google AI`, etc.).
  - Output formats: `keep` (preserves source container format), `jpeg`, `png`, and `webp`.
- **Cleaner API (`src/app/api/scrubber/route.ts`)**:
  - Multipart file upload supporting up to 50 files per batch.
  - Returns structured `ScrubAudit` summaries and clean base64 data URLs.
  - Direct ZIP archive download via `?download=zip`.
- **UI Components & Pages (Screens 08 & 09)**:
  - `src/app/(app)/scrubber/page.tsx`: Full Screen 09 Neobrutalist design with drag-and-drop dropzone, output format selector, real-time scrubbing status, side-by-side Before vs. After results table with metadata chunk chips, and "Download all clean (.zip)" batch export.
  - `src/components/forensics-audit-modal.tsx`: Screen 08 Forensics audit modal showing Before vs. After stats, per-segment chunk audit table, method note, "Copy audit JSON", and individual download button.
  - Activated "Metadata Cleaner" in `src/app/(app)/_components/nav-links.tsx`.
- **Automated Tests**:
  - `tests/helpers/synthetic-images.ts`: Helpers injecting real binary metadata segments into valid Sharp images (JPEG APP11 C2PA, APP1 XMP `trainedAlgorithmicMedia`, EXIF, IPTC; PNG `caBX`, `iTXt`, `tEXt`, `eXIf`; WebP `C2PA`, `XMP `).
  - `tests/unit/image-metadata-scrubber.test.ts`: 9 unit tests verifying detection, 100% metadata stripping, orientation preservation, dimensions preservation, format conversion, and clean verification.
  - `tests/integration/scrubber-api.test.ts`: 4 integration tests verifying API endpoint, multipart uploads, batch aggregate stats, direct ZIP generation, and error handling.
- **Notes for Ticket 10**:
  - Reusable module: import `{ sanitizeImageBuffer, assertZeroMetadataAndC2PA }` from `@/services/image-metadata-scrubber` (or types from `@/services/image-metadata-types`).
  - When saving generated `Scene Variant` buffers in Ticket 10, run them through `sanitizeImageBuffer(buffer, { format: 'jpeg', quality: 95 })` and persist `audit` into `scene_variants.scrub_audit`.
  - The `ForensicsAuditModal` component in `src/components/forensics-audit-modal.tsx` can be imported directly into the Listing Studio workbench and opened whenever an Operator clicks the "Clean badge" (`🛡️ Clean: 0 EXIF / 0 C2PA`) on any variant card.

