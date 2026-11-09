# 07: Sanitized Asset Metadata Scrubber (`sharp` 0-EXIF / 0-C2PA) & Standalone Cleaner UI

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** The deterministic image metadata sanitization engine (`sanitizeImageBuffer`) that inspects incoming PNG, JPEG, and WebP buffers for AI provenance and container metadata (`EXIF`, `XMP` `trainedAlgorithmicMedia`, `IPTC`, `ICC`, PNG `caBX`/`tEXt`/`iTXt`/`zTXt`/`eXIf` chunks, and JPEG/WebP `APP11` `C2PA/JUMBF` boxes), decodes images to raw uncompressed sRGB pixel buffers via `sharp`, and re-encodes 100% clean **`Sanitized Assets`** with a verified before/after forensics audit—exposed both as a reusable core pipeline module and as the standalone **Quick Metadata Cleaner** UI tab where Operators can drag-and-drop external images and download a clean ZIP bundle.

**Blocked by:** [06: Multi-Tenant Foundation — Supabase Auth, Workspaces, Shop Profiles & Credit Wallet](./06-multi-tenant-auth-workspaces-and-credit-wallet.md)

**Status:** ready-for-agent

- [ ] `sanitizeImageBuffer` decodes input JPEG, PNG, and WebP images to raw uncompressed sRGB pixel bytes (`sharp(buf).rotate().toColorspace('srgb').raw().toBuffer()`) and re-encodes a brand-new container without `.withMetadata()`, preserving pixel dimensions and visual orientation.
- [ ] The scrubber returns a structured `scrub_audit` summary detailing detected incoming metadata markers (`EXIF`, `XMP`, `IPTC`, `C2PA/JUMBF` `APP11`/`caBX`, PNG text chunks, bytes stripped) and verifies `clean_verified: true` (`0` metadata chunks remaining) on the output buffer.
- [ ] In the **Quick Metadata Cleaner** UI tab, an Operator can drag and drop one or more PNG/JPEG/WebP files, view the per-image **Before vs. After Forensics Audit** (`🛡️ Clean: 0 EXIF / 0 C2PA`), and download individual `Sanitized Assets` or a batch `.zip` archive.
- [ ] Automated tests inject synthetic JPEG, PNG, and WebP buffers containing `EXIF`, `XMP` (`trainedAlgorithmicMedia`), PNG `tEXt`/`iTXt`/`caBX`, and JPEG `APP11` (`0xFFEB` JUMBF/C2PA) segments and verify that 100% of metadata segments are stripped while image dimensions remain intact.
