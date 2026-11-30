import { ValidationError } from "@/services/errors";
import { MAX_UPLOAD_BYTES, OVERSIZE_UPLOAD_MESSAGE } from "@/lib/single-file-upload";

/**
 * Server-side checks for photos uploaded by Operators. The browser-supplied
 * `file.type` is never trusted: the type comes from the file's own bytes.
 */

export const UNSUPPORTED_IMAGE_MESSAGE =
  "Unsupported file type. Use JPEG, PNG, WebP, AVIF, GIF or HEIC.";

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"]);
const AVIF_BRANDS = new Set(["avif", "avis"]);

/** Image MIME type from the file signature, or null when it is not a supported image. */
export function sniffImageType(buf: Uint8Array): string | null {
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...Array.from(buf.subarray(start, end)));

  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (buf.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a")) return "image/gif";
  if (buf.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (buf.length >= 12 && ascii(4, 8) === "ftyp") {
    // ISO-BMFF: major brand at 8..12, compatible brands after the minor version.
    const declared = ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0;
    const boxSize = Math.min(buf.length, declared, 256);
    const brands = [ascii(8, 12)];
    for (let i = 16; i + 4 <= boxSize; i += 4) brands.push(ascii(i, i + 4));
    if (brands.some((b) => AVIF_BRANDS.has(b))) return "image/avif";
    if (brands.some((b) => HEIC_BRANDS.has(b))) return "image/heic";
  }
  return null;
}

/**
 * Reads one uploaded photo: refuses files over 4 MB and anything that is not
 * JPEG, PNG, WebP, AVIF, GIF or HEIC (ValidationError, 422). Returns the
 * bytes with the sniffed content type.
 */
export async function readUploadedImage(
  file: File
): Promise<{ buffer: Buffer; contentType: string }> {
  if (file.size > MAX_UPLOAD_BYTES) throw new ValidationError(OVERSIZE_UPLOAD_MESSAGE);
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > MAX_UPLOAD_BYTES) throw new ValidationError(OVERSIZE_UPLOAD_MESSAGE);
  const contentType = sniffImageType(buffer);
  if (!contentType) throw new ValidationError(UNSUPPORTED_IMAGE_MESSAGE);
  return { buffer, contentType };
}
