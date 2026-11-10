import { describe, it, expect } from 'vitest';
import { POST } from '../../src/app/api/scrubber/route';
import {
  createSyntheticTaintedJpeg,
  createSyntheticTaintedPng,
} from '../helpers/synthetic-images';
import JSZip from 'jszip';
import sharp from 'sharp';

describe('Scrubber API Route POST /api/scrubber', () => {
  it('scrubs a single tainted JPEG uploaded via FormData and returns audit details', async () => {
    const taintedJpeg = await createSyntheticTaintedJpeg(40, 40);

    const formData = new FormData();
    const blob = new Blob([taintedJpeg], { type: 'image/jpeg' });
    formData.append('files', blob, 'hero-shot.jpg');
    formData.append('output_format', 'keep');

    const req = new Request('http://localhost:3000/api/scrubber', {
      method: 'POST',
      body: formData,
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.files).toHaveLength(1);
    expect(data.files[0].original_name).toBe('hero-shot.jpg');
    expect(data.files[0].clean_name).toMatch(/clean_hero-shot\.jpg|hero-shot_clean\.jpg/);
    expect(data.files[0].audit.clean_verified).toBe(true);
    expect(data.files[0].audit.after_metadata_bytes).toBe(0);
    expect(data.files[0].audit.before_metadata_bytes).toBeGreaterThan(0);
    expect(data.files[0].data_base64).toBeDefined();

    // Verify the returned image data is a valid clean JPEG
    const cleanBuffer = Buffer.from(data.files[0].data_base64, 'base64');
    const meta = await sharp(cleanBuffer).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(40);
    expect(meta.height).toBe(40);
    expect(meta.exif).toBeUndefined();
  });

  it('scrubs multiple batch files (JPEG + PNG) and aggregates removed metadata stats', async () => {
    const taintedJpeg = await createSyntheticTaintedJpeg(32, 32);
    const taintedPng = await createSyntheticTaintedPng(32, 32);

    const formData = new FormData();
    formData.append('files', new Blob([taintedJpeg], { type: 'image/jpeg' }), 'flatlay.jpg');
    formData.append('files', new Blob([taintedPng], { type: 'image/png' }), 'banner.png');
    formData.append('output_format', 'keep');

    const req = new Request('http://localhost:3000/api/scrubber', {
      method: 'POST',
      body: formData,
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.files_scrubbed_count).toBe(2);
    expect(data.total_metadata_removed_bytes).toBeGreaterThan(0);
    expect(data.files).toHaveLength(2);
    expect(data.files[0].audit.output_format).toBe('jpeg');
    expect(data.files[1].audit.output_format).toBe('png');
  });

  it('supports returning a clean ZIP archive directly when download=zip is requested', async () => {
    const taintedJpeg = await createSyntheticTaintedJpeg(32, 32);
    const taintedPng = await createSyntheticTaintedPng(32, 32);

    const formData = new FormData();
    formData.append('files', new Blob([taintedJpeg], { type: 'image/jpeg' }), 'photo1.jpg');
    formData.append('files', new Blob([taintedPng], { type: 'image/png' }), 'photo2.png');

    const req = new Request('http://localhost:3000/api/scrubber?download=zip', {
      method: 'POST',
      body: formData,
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toContain('attachment; filename="sanitized_assets.zip"');

    const zipBuffer = Buffer.from(await res.arrayBuffer());
    const zip = await JSZip.loadAsync(zipBuffer);
    const fileNames = Object.keys(zip.files);
    expect(fileNames.length).toBe(2);
    expect(fileNames.some((f) => f.includes('photo1'))).toBe(true);
    expect(fileNames.some((f) => f.includes('photo2'))).toBe(true);
  });

  it('rejects empty payloads with 400 Bad Request', async () => {
    const formData = new FormData();
    const req = new Request('http://localhost:3000/api/scrubber', {
      method: 'POST',
      body: formData,
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });
});
