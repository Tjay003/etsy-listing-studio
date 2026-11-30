import { describe, it, expect, vi, beforeEach } from 'vitest';
import { deflateSync } from 'node:zlib';
import { POST } from '../../src/app/api/scrubber/route';
import { getApiAuthContext } from '../../src/lib/api-auth';
import { UnauthorizedError } from '../../src/services/errors';
import {
  createSyntheticTaintedJpeg,
  createSyntheticTaintedPng,
} from '../helpers/synthetic-images';
import {
  SCRUB_AUDIT_HEADER,
  decodeScrubAuditHeader,
} from '../../src/services/image-metadata-types';
import sharp from 'sharp';

vi.mock('../../src/lib/api-auth', () => ({ getApiAuthContext: vi.fn() }));
const mockedAuth = vi.mocked(getApiAuthContext);

function signInAs(workspaceId: string) {
  mockedAuth.mockResolvedValue({
    workspaceId,
    activeShopId: 'shop-1',
    user: { id: 'user-1', email: 'op@example.com' },
    authMethod: 'session',
    client: {} as never,
  });
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A tiny PNG whose header claims width x height pixels (decompression bomb). */
function pngWithHeader(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(Buffer.alloc(1024))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

beforeEach(() => {
  mockedAuth.mockReset();
  signInAs(`ws-${Math.random().toString(36).slice(2)}`);
});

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

  it('rejects requests without a session with 401', async () => {
    mockedAuth.mockRejectedValue(new UnauthorizedError());
    const taintedJpeg = await createSyntheticTaintedJpeg(16, 16);

    const res = await POST(
      scrubRequest([{ data: taintedJpeg, type: 'image/jpeg', name: 'a.jpg' }]),
    );
    expect(res.status).toBe(401);
  });

  it('rejects a 50,000 x 50,000 PNG header with 422 and keeps serving', async () => {
    const bomb = pngWithHeader(50_000, 50_000);
    expect(bomb.length).toBeLessThan(10_000);

    const res = await POST(scrubRequest([{ data: bomb, type: 'image/png', name: 'bomb.png' }]));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/megapixels/);

    const taintedJpeg = await createSyntheticTaintedJpeg(16, 16);
    const after = await POST(
      scrubRequest([{ data: taintedJpeg, type: 'image/jpeg', name: 'ok.jpg' }]),
    );
    expect(after.status).toBe(200);
  });

  it('rejects files over 4 MB with 422', async () => {
    const big = Buffer.alloc(4 * 1024 * 1024 + 1);
    const res = await POST(scrubRequest([{ data: big, type: 'image/jpeg', name: 'big.jpg' }]));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/4 MB/);
  });

  it('rejects non-image MIME types with 422', async () => {
    const res = await POST(
      scrubRequest([{ data: Buffer.from('hello'), type: 'text/plain', name: 'notes.txt' }]),
    );
    expect(res.status).toBe(422);
  });

  it('allows 60 files per minute per workspace, then answers 429', async () => {
    signInAs('ws-rate-limit');
    // Rejected-but-counted requests keep this fast: the limit is per file sent.
    for (let i = 0; i < 60; i++) {
      const res = await POST(
        scrubRequest([{ data: Buffer.from('x'), type: 'text/plain', name: `n${i}.txt` }]),
      );
      expect(res.status).toBe(422);
    }
    const limited = await POST(
      scrubRequest([{ data: Buffer.from('x'), type: 'text/plain', name: 'n61.txt' }]),
    );
    expect(limited.status).toBe(429);

    // Another workspace is unaffected.
    signInAs('ws-other');
    const other = await POST(
      scrubRequest([{ data: Buffer.from('x'), type: 'text/plain', name: 'o.txt' }]),
    );
    expect(other.status).toBe(422);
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
