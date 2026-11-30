import { describe, it, expect } from 'vitest';
import { POST } from '../../src/app/api/scrubber/route';
import {
  createSyntheticTaintedJpeg,
  createSyntheticTaintedPng,
} from '../helpers/synthetic-images';
import {
  SCRUB_AUDIT_HEADER,
  decodeScrubAuditHeader,
} from '../../src/services/image-metadata-types';
import sharp from 'sharp';

function scrubRequest(
  files: Array<{ data: Buffer; type: string; name: string }>,
  outputFormat = 'keep',
) {
  const formData = new FormData();
  for (const f of files) {
    formData.append('file', new Blob([f.data], { type: f.type }), f.name);
  }
  formData.append('output_format', outputFormat);
  return new Request('http://localhost:3000/api/scrubber', {
    method: 'POST',
    body: formData,
  });
}

describe('Scrubber API Route POST /api/scrubber', () => {
  it('returns the cleaned JPEG as a binary body with a parseable X-Scrub-Audit header', async () => {
    const taintedJpeg = await createSyntheticTaintedJpeg(40, 40);

    const res = await POST(
      scrubRequest([{ data: taintedJpeg, type: 'image/jpeg', name: 'hero-shot.jpg' }]),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');

    const header = res.headers.get(SCRUB_AUDIT_HEADER);
    expect(header).toBeTruthy();
    expect(header!.length).toBeLessThanOrEqual(4096);
    expect(/^[\x20-\x7e]*$/.test(header!)).toBe(true);

    const audit = decodeScrubAuditHeader(header!);
    expect(audit.clean_verified).toBe(true);
    expect(audit.after_metadata_bytes).toBe(0);
    expect(audit.before_metadata_bytes).toBeGreaterThan(0);
    expect(audit.output_format).toBe('jpeg');
    expect(audit.detected_chunks.length).toBeGreaterThan(0);

    const cleanBuffer = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(cleanBuffer).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(40);
    expect(meta.height).toBe(40);
    expect(meta.exif).toBeUndefined();
    expect(audit.after_size_bytes).toBe(cleanBuffer.length);
  });

  it('keeps PNG output for a PNG input', async () => {
    const taintedPng = await createSyntheticTaintedPng(32, 32);

    const res = await POST(
      scrubRequest([{ data: taintedPng, type: 'image/png', name: 'banner.png' }]),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(decodeScrubAuditHeader(res.headers.get(SCRUB_AUDIT_HEADER)!).output_format).toBe('png');
  });

  it('rejects more than one file per request with 400', async () => {
    const taintedJpeg = await createSyntheticTaintedJpeg(16, 16);
    const res = await POST(
      scrubRequest([
        { data: taintedJpeg, type: 'image/jpeg', name: 'a.jpg' },
        { data: taintedJpeg, type: 'image/jpeg', name: 'b.jpg' },
      ]),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/one file/i);
  });

  it('rejects empty payloads with 400 Bad Request', async () => {
    const res = await POST(
      new Request('http://localhost:3000/api/scrubber', {
        method: 'POST',
        body: new FormData(),
      }),
    );
    expect(res.status).toBe(400);
  });
});
