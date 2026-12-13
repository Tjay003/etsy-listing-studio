# Cleaner (metadata scrubber)

The Cleaner strips EXIF, XMP, IPTC, C2PA and color-profile chunks from any image by re-encoding raw pixels. The seller uploads images, sees how much metadata was removed with a per-file forensics audit, and downloads clean copies one by one or as a ZIP. It costs no credits.

## Sub-features

- `scrub-upload` uploads PNG/JPEG/WEBP (up to 4 MB each) and shows `N file(s) scrubbed` plus the bytes of metadata removed.
- `scrub-audit` opens the `Forensics audit` dialog for a file.
- `scrub-download` downloads `clean_<original name>` with no EXIF.
- `scrub-zip` (not driven) downloads `sanitized_assets.zip` via `Download all clean (.zip)`.

## How to get to it (user POV)

- Sidebar `Cleaner` (under Tools & Setup) → `/scrubber`, heading `Quick Metadata Cleaner`.
- Drop files on the card, or `Choose files` (hidden `input[type=file][accept="image/png,image/jpeg,image/webp"]`). The `Output` select keeps the format or converts to JPEG/PNG/WEBP.

## Driving it with drive.mjs

Preconditions:

- The doctor passes. The journey makes a JPEG carrying EXIF (`Make: VerifyCam`).

- **Upload.** `setInputFiles` on the hidden input. Heading `/1 file scrubbed/` appears, with a `… metadata removed` chip and the row's `EXIF` before-badge.
- **Audit.** Click the visible button `View audit for camera-shot.jpg`. Dialog `Forensics audit` opens. Close it with `Close`.
- **Download.** Click the visible button `Download clean_camera-shot.jpg` while waiting for the Playwright `download` event. The file saves to `downloads/clean_camera-shot.jpg`.
- **Side effect.** `sharp(download).metadata().exif` is undefined while the input had EXIF, and the width is unchanged.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs scrubber`.

## Gotchas

- The clean file name is `clean_<original>`, not the original name. A `Download <original>` selector never matches, and the drive then times out waiting for the download.
- The page renders the result list twice (a compact list below `lg` and a table at `lg+`). Add `.filter({ visible: true })` to row buttons.
- Nothing is persisted server-side: `/api/scrubber` returns the clean bytes in the response. The proof is the downloaded file, not a DB row.
