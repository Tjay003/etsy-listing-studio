# 04: Decide: strip EXIF from raw uploads?

**Parent Spec:** [Verify-skill findings](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Type:** grilling (owner decision)
**Estimated Effort:** Small once decided

## Problem
When a seller drops photos into Harvest, `ingestManualProduct` (`src/services/ingest-service.ts:479`) uploads the original bytes unchanged (`storage.upload` at `:557`, key from `rawImageKey` `:621`). The `harvest-photo-drop` journey confirmed that a JPEG with EXIF (camera make, GPS) is stored with its EXIF intact.

What is already scrubbed:
- Listing-pack exports run every image through `sanitizeImageBuffer` (`src/services/listing-pack-export-service.ts:257`).
- Generated scenes are scrubbed before upload (`src/services/scene-generation-service.ts:250`).

So EXIF never reaches an export. It does sit in storage, and it reaches whatever else reads the raw object: Studio previews, the contact sheet sent to AI providers, and any URL that serves the object.

## Open questions
1. Are raw objects ever reachable outside the workspace (public bucket URLs, long-lived signed URLs, the contact sheet sent to Gemini or OpenAI)? If yes, GPS in a seller's own camera photos is a privacy leak.
2. Do we ever need the original EXIF, for example the forensics audit, orientation, or provenance? If not, strip it at upload.
3. Strip all metadata, or keep only orientation (auto-rotate, then drop everything)? Does the stored "original" need to stay byte-identical for any feature?

## If the answer is "strip at upload"
- In `ingestManualProduct` and `addManualProductImage` (`:648`), pass each buffer through `sanitizeImageBuffer` before `storage.upload`, keeping pixel dimensions.
- Integration test: upload a JPEG with GPS EXIF, read the stored object back, and assert there is no EXIF and the width is unchanged.
- Verify: `harvest-photo-drop` journey asserts the stored file has no EXIF.

## Resolution
- Owner decision: strip all metadata at upload, turn the photo upright first, keep the pixel size.
- `cleanUploadedPhoto` (`src/services/image-metadata-scrubber.ts`) runs in `ingestManualProduct` and `addManualProductImage`, before any insert, so an unreadable photo leaves no empty product. The shop slot-template upload uses it too, and no longer trusts the browser's file type.
- JPEG, PNG and WebP keep their format. AVIF and GIF become WebP. The key's extension follows the real format.
- Saving again can grow a file, and one response can serve at most 4.5 MB. A result over 4 MB is saved as a smaller WebP.
- HEIC is refused with a message. `sharp` cannot decode it, so its GPS could not be removed. Chrome and the AI contact sheet could not read stored HEIC files either.
- Not covered: photos stored before this change, and supplier photos linked by URL (never copied here).
- Tests: `clean-uploaded-photo`, `slot-template-upload`, `ingest-service`, and the `harvest-photo-drop` journey.
