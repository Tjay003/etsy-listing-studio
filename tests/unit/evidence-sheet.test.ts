import { describe, it, expect } from "vitest";
import sharp from "sharp";
import {
  prepareEvidenceSheet,
  type EvidenceImageInput,
} from "@/services/evidence-sheet";

describe("evidence-sheet service (Seam 1)", () => {
  it("prioritizes reference image first, then description, main, and variation roles", async () => {
    // Create simple solid color 50x50 PNG buffers for testing
    const redBuf = await sharp({
      create: { width: 50, height: 50, channels: 3, background: { r: 255, g: 0, b: 0 } },
    }).png().toBuffer();

    const greenBuf = await sharp({
      create: { width: 50, height: 50, channels: 3, background: { r: 0, g: 255, b: 0 } },
    }).png().toBuffer();

    const blueBuf = await sharp({
      create: { width: 50, height: 50, channels: 3, background: { r: 0, g: 0, b: 255 } },
    }).png().toBuffer();

    const yellowBuf = await sharp({
      create: { width: 50, height: 50, channels: 3, background: { r: 255, g: 255, b: 0 } },
    }).png().toBuffer();

    const sampleImages: EvidenceImageInput[] = [
      { id: "img-var-1", role: "variation", sort_index: 0, buffer: redBuf },
      { id: "img-main-1", role: "main", sort_index: 0, buffer: greenBuf },
      { id: "img-desc-1", role: "description", sort_index: 0, buffer: blueBuf },
      { id: "img-ref-1", role: "main", sort_index: 1, buffer: yellowBuf },
    ];

    const result = await prepareEvidenceSheet({
      images: sampleImages,
      referenceImageId: "img-ref-1",
    });

    expect(result.contactSheetBuffer).toBeInstanceOf(Buffer);
    expect(result.width).toBe(6 * 220); // 1320
    expect(result.height).toBe(1 * 220); // 220 (4 images in 1 row)
    expect(result.manifest.images).toHaveLength(4);

    // 1st must be reference image
    expect(result.manifest.images[0].id).toBe("img-ref-1");
    expect(result.manifest.images[0].position).toBe(1);
    expect(result.manifest.images[0].reference).toBe(true);

    // 2nd must be description
    expect(result.manifest.images[1].id).toBe("img-desc-1");
    expect(result.manifest.images[1].role).toBe("description");

    // 3rd must be main
    expect(result.manifest.images[2].id).toBe("img-main-1");
    expect(result.manifest.images[2].role).toBe("main");

    // 4th must be variation
    expect(result.manifest.images[3].id).toBe("img-var-1");
    expect(result.manifest.images[3].role).toBe("variation");

    // Check sharp metadata of generated contact sheet
    const metadata = await sharp(result.contactSheetBuffer).metadata();
    expect(metadata.format).toBe("jpeg");
    expect(metadata.width).toBe(1320);
    expect(metadata.height).toBe(220);
  });

  it("limits maximum images to 48 and arranges in 6-column grid", async () => {
    const tileBuf = await sharp({
      create: { width: 30, height: 30, channels: 3, background: { r: 100, g: 100, b: 100 } },
    }).png().toBuffer();

    // Create 55 images
    const manyImages: EvidenceImageInput[] = Array.from({ length: 55 }, (_, i) => ({
      id: `img-${i + 1}`,
      role: "main" as const,
      sort_index: i,
      buffer: tileBuf,
    }));

    const result = await prepareEvidenceSheet({
      images: manyImages,
    });

    expect(result.manifest.images).toHaveLength(48);
    // 48 images with 6 columns = 8 rows
    expect(result.height).toBe(8 * 220);
  });

  it("prioritizes sizingImageIds right after referenceImageId and emits tileBuffers when requested", async () => {
    const buf = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 200, g: 200, b: 200 } },
    })
      .png()
      .toBuffer();

    const images: EvidenceImageInput[] = [
      { id: "img-main", role: "main", sort_index: 0, buffer: buf },
      { id: "img-var-size", role: "variation", sort_index: 5, buffer: buf },
      { id: "img-ref", role: "main", sort_index: 2, buffer: buf },
    ];

    const result = await prepareEvidenceSheet({
      images,
      referenceImageId: "img-ref",
      sizingImageIds: ["img-var-size"],
      includeTileBuffers: true,
    });

    expect(result.manifest.images.map((i) => i.id)).toEqual([
      "img-ref",
      "img-var-size",
      "img-main",
    ]);
    expect(result.manifest.images[1].sizing).toBe(true);
    expect(result.manifest.images[0].sizing).toBe(false);
    expect(result.tileBuffers).toHaveLength(3);
    expect(result.tileBuffers?.[1].position).toBe(2);
    expect(result.tileBuffers?.[1].buffer.length).toBeGreaterThan(0);
  });
});
