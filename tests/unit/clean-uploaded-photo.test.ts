import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES } from "@/lib/single-file-upload";
import { assertZeroMetadataAndC2PA, cleanUploadedPhoto } from "@/services/image-metadata-scrubber";
import { createBasePng, createGpsJpeg } from "../helpers/synthetic-images";

describe("cleanUploadedPhoto", () => {
  it("drops GPS and all other metadata, and turns the photo upright at full size", async () => {
    const input = await createGpsJpeg(60, 40);
    const before = await sharp(input).metadata();
    expect(before.exif?.includes("PhoneCam")).toBe(true);
    expect(before.orientation).toBe(6);

    const photo = await cleanUploadedPhoto(input);
    const after = await sharp(photo.buffer).metadata();
    expect(after.exif).toBeUndefined();
    expect(after.orientation).toBeUndefined();
    expect([after.width, after.height]).toEqual([40, 60]);
    await assertZeroMetadataAndC2PA(photo.buffer);
    expect(photo).toMatchObject({ contentType: "image/jpeg", ext: "jpg" });
  });

  it("keeps PNG as PNG, and turns other formats into WebP so transparency survives", async () => {
    expect(await cleanUploadedPhoto(await createBasePng())).toMatchObject({ contentType: "image/png", ext: "png" });

    const gif = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    }).gif().toBuffer();
    const photo = await cleanUploadedPhoto(gif);
    expect(photo).toMatchObject({ contentType: "image/webp", ext: "webp" });
    expect((await sharp(photo.buffer).stats()).isOpaque).toBe(false);
  });

  it("keeps the result under the serving limit when cleaning makes the file bigger", async () => {
    // Noise saved at medium quality grows a lot when saved again at high quality.
    const noisy = await sharp(randomBytes(3500 * 3500 * 3), { raw: { width: 3500, height: 3500, channels: 3 } })
      .blur(1)
      .jpeg({ quality: 80 })
      .toBuffer();
    expect(noisy.length).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
    const plain = await sharp(noisy).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
    expect(plain.length).toBeGreaterThan(MAX_UPLOAD_BYTES);

    const photo = await cleanUploadedPhoto(noisy);
    expect(photo.buffer.length).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
    expect((await sharp(photo.buffer).metadata()).width).toBe(3500);
  });

  it("refuses HEIC with a message that says what to do, and refuses broken files", async () => {
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic\0\0\0\0mif1heic")]);
    await expect(cleanUploadedPhoto(heic)).rejects.toThrow(/HEIC.*JPEG/);
    await expect(cleanUploadedPhoto(Buffer.from("not an image"))).rejects.toThrow(/could not be decoded/);
  });
});
