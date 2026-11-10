import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import {
  inspectImageMetadata,
  sanitizeImageBuffer,
  assertZeroMetadataAndC2PA,
} from '../../src/services/image-metadata-scrubber';
import {
  createSyntheticTaintedJpeg,
  createSyntheticTaintedPng,
  createSyntheticTaintedWebp,
  createBaseJpeg,
} from '../helpers/synthetic-images';

describe('Image Metadata Scrubber & Forensics Audit (Ticket 07)', () => {
  describe('inspectImageMetadata', () => {
    it('detects C2PA APP11, XMP trainedAlgorithmicMedia, EXIF, and IPTC in tainted JPEG', async () => {
      const taintedJpeg = await createSyntheticTaintedJpeg(64, 48);
      const audit = await inspectImageMetadata(taintedJpeg);

      expect(audit.format).toBe('jpeg');
      expect(audit.width).toBe(64);
      expect(audit.height).toBe(48);
      expect(audit.hasC2PA).toBe(true);
      expect(audit.hasAIProvenance).toBe(true);
      expect(audit.hasExif).toBe(true);
      expect(audit.hasXmp).toBe(true);
      expect(audit.hasIptc).toBe(true);
      expect(audit.totalMetadataBytes).toBeGreaterThan(0);

      // Verify detected chunk labels
      const detectedNames = audit.markers.map((m) => m.name);
      expect(detectedNames).toContain('C2PA / JUMBF manifest');
      expect(detectedNames).toContain('XMP DigitalSourceType');
      expect(detectedNames).toContain('EXIF');
      expect(detectedNames).toContain('IPTC');

      const c2paMarker = audit.markers.find((m) => m.name === 'C2PA / JUMBF manifest');
      expect(c2paMarker?.status).toBe('danger');
      expect(c2paMarker?.detail).toContain('APP11');

      const xmpMarker = audit.markers.find((m) => m.name === 'XMP DigitalSourceType');
      expect(xmpMarker?.status).toBe('danger');
      expect(xmpMarker?.detail).toContain('trainedAlgorithmicMedia');
    });

    it('detects caBX, iTXt trainedAlgorithmicMedia, tEXt, and eXIf in tainted PNG', async () => {
      const taintedPng = await createSyntheticTaintedPng(50, 50);
      const audit = await inspectImageMetadata(taintedPng);

      expect(audit.format).toBe('png');
      expect(audit.hasC2PA).toBe(true);
      expect(audit.hasAIProvenance).toBe(true);
      expect(audit.hasPngText).toBe(true);

      const detected = audit.markers.map((m) => m.name);
      expect(detected).toContain('C2PA caBX');
      expect(detected).toContain('PNG text chunks (tEXt/iTXt/zTXt)');
    });

    it('detects C2PA and XMP chunks in tainted WebP', async () => {
      const taintedWebp = await createSyntheticTaintedWebp(40, 40);
      const audit = await inspectImageMetadata(taintedWebp);

      expect(audit.format).toBe('webp');
      expect(audit.hasC2PA).toBe(true);
      expect(audit.hasAIProvenance).toBe(true);
    });
  });

  describe('sanitizeImageBuffer', () => {
    it('scrubs tainted JPEG to raw sRGB pixels, producing a 100% clean container with clean_verified: true', async () => {
      const taintedJpeg = await createSyntheticTaintedJpeg(64, 48);
      const result = await sanitizeImageBuffer(taintedJpeg, { format: 'jpeg' });

      // Clean verification assertions
      expect(result.audit.clean_verified).toBe(true);
      expect(result.audit.after_metadata_bytes).toBe(0);
      expect(result.audit.before_metadata_bytes).toBeGreaterThan(0);
      expect(result.audit.output_format).toBe('jpeg');
      expect(result.audit.width).toBe(64);
      expect(result.audit.height).toBe(48);

      // Verify output buffer using sharp and binary assertions
      const meta = await sharp(result.sanitized_buffer).metadata();
      expect(meta.format).toBe('jpeg');
      expect(meta.width).toBe(64);
      expect(meta.height).toBe(48);
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.iptc).toBeUndefined();

      await assertZeroMetadataAndC2PA(result.sanitized_buffer);
    });

    it('scrubs tainted PNG, removing all caBX/tEXt/iTXt chunks while preserving dimensions', async () => {
      const taintedPng = await createSyntheticTaintedPng(50, 50);
      const result = await sanitizeImageBuffer(taintedPng, { format: 'png' });

      expect(result.audit.clean_verified).toBe(true);
      expect(result.audit.output_format).toBe('png');
      expect(result.audit.width).toBe(50);
      expect(result.audit.height).toBe(50);

      const meta = await sharp(result.sanitized_buffer).metadata();
      expect(meta.format).toBe('png');
      expect(meta.width).toBe(50);
      expect(meta.height).toBe(50);

      await assertZeroMetadataAndC2PA(result.sanitized_buffer);
    });

    it('scrubs tainted WebP and can convert formats (e.g. WebP to JPEG q95)', async () => {
      const taintedWebp = await createSyntheticTaintedWebp(40, 40);
      const result = await sanitizeImageBuffer(taintedWebp, { format: 'jpeg', quality: 95 });

      expect(result.audit.clean_verified).toBe(true);
      expect(result.audit.output_format).toBe('jpeg');
      expect(result.audit.width).toBe(40);
      expect(result.audit.height).toBe(40);

      const meta = await sharp(result.sanitized_buffer).metadata();
      expect(meta.format).toBe('jpeg');
      await assertZeroMetadataAndC2PA(result.sanitized_buffer);
    });

    it('handles keep format option correctly', async () => {
      const basePng = await createSyntheticTaintedPng(32, 32);
      const result = await sanitizeImageBuffer(basePng, { format: 'keep' });
      expect(result.audit.output_format).toBe('png');

      const baseJpeg = await createBaseJpeg(32, 32);
      const resultJpeg = await sanitizeImageBuffer(baseJpeg, { format: 'keep' });
      expect(resultJpeg.audit.output_format).toBe('jpeg');
    });

    it('preserves visual orientation by auto-rotating pixels when EXIF orientation is present', async () => {
      // Create a 40x20 image with EXIF orientation 6 (90 degrees CW)
      const orientedJpeg = await sharp({
        create: { width: 40, height: 20, channels: 3, background: { r: 255, g: 0, b: 0 } },
      })
        .withMetadata({ orientation: 6 })
        .jpeg()
        .toBuffer();

      const result = await sanitizeImageBuffer(orientedJpeg, { format: 'jpeg' });
      // Visual orientation rotated: 40x20 rotated 90 deg becomes 20x40
      expect(result.audit.width).toBe(20);
      expect(result.audit.height).toBe(40);
      expect(result.audit.clean_verified).toBe(true);

      const meta = await sharp(result.sanitized_buffer).metadata();
      expect(meta.width).toBe(20);
      expect(meta.height).toBe(40);
      expect(meta.orientation).toBeUndefined();
    });

    it('fails assertZeroMetadataAndC2PA on tainted buffer', async () => {
      const taintedJpeg = await createSyntheticTaintedJpeg(32, 32);
      await expect(assertZeroMetadataAndC2PA(taintedJpeg)).rejects.toThrow();
    });
  });
});
