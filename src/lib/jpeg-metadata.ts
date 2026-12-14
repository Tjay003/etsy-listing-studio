/**
 * JPEG segment scan with no `sharp` and no Node APIs, so the browser export
 * can re-check stored photos. The server scrubber imports the parser too.
 */

export interface JpegSegment {
  marker: number;
  /** Segment length including the 2 marker bytes. */
  length: number;
  data: Uint8Array;
}

export function isJpeg(buf: Uint8Array): boolean {
  return buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8;
}

/** The marker segments before the image data (stops at SOS or EOI). */
export function parseJpegSegments(buf: Uint8Array): JpegSegment[] {
  const segments: JpegSegment[] = [];
  let offset = 2; // skip SOI (0xFFD8)

  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }

    const marker = buf[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      // SOS (Start of Scan) or EOI (End of Image)
      break;
    }

    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      // Restart markers or stuffed byte
      offset += 2;
      continue;
    }

    const len = (buf[offset + 2] << 8) | buf[offset + 3];
    const dataEnd = offset + 2 + len;
    if (dataEnd > buf.length) break;

    segments.push({
      marker,
      length: len + 2,
      data: buf.subarray(offset + 4, dataEnd),
    });

    offset = dataEnd;
  }

  return segments;
}

function latin1(bytes: Uint8Array, max = 64): string {
  let out = "";
  const end = Math.min(bytes.length, max);
  for (let i = 0; i < end; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/**
 * Metadata a Sanitized Asset must not carry: APP1 Exif/XMP, APP11 JUMBF/C2PA
 * and APP13 IPTC. `sanitizeImageBuffer` emits none of these (no APPn at all),
 * so any hit means the stored bytes were not scrubbed. Returns `[]` for a
 * clean JPEG and for bytes that are not a JPEG.
 */
export function findJpegMetadataSegments(bytes: Uint8Array): string[] {
  if (!isJpeg(bytes)) return [];
  const found = new Set<string>();
  for (const seg of parseJpegSegments(bytes)) {
    if (seg.marker === 0xe1) {
      const head = latin1(seg.data);
      if (head.startsWith("Exif\x00")) found.add("Exif");
      else if (head.includes("http://ns.adobe.com/xap/1.0/") || head.includes("http://ns.adobe.com/xmp/")) found.add("XMP");
      else found.add("APP1");
    } else if (seg.marker === 0xeb) {
      found.add("C2PA/JUMBF");
    } else if (seg.marker === 0xed) {
      found.add("IPTC");
    }
  }
  return [...found];
}
