import { describe, it, expect } from "vitest";
import { findJpegMetadataSegments, parseJpegSegments } from "../../src/lib/jpeg-metadata";
import { sanitizeImageBuffer } from "../../src/services/image-metadata-scrubber";
import {
  createBaseJpeg,
  createSyntheticTaintedJpeg,
  injectJpegSegment,
} from "../helpers/synthetic-images";

const exifPayload = Buffer.from("Exif\x00\x00MM\x00*\x00\x00\x00\x08", "latin1");
const xmpPayload = Buffer.from(
  'http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta>',
  "latin1"
);
const iptcPayload = Buffer.from("Photoshop 3.0\x008BIM\x04\x04\x00\x00", "latin1");
const jumbfPayload = Buffer.from("JP\x00\x00jumbc2pa manifest", "latin1");

describe("jpeg-metadata (browser-safe segment scan)", () => {
  it("parses segments from a plain Uint8Array", async () => {
    const base = await createBaseJpeg();
    const segments = parseJpegSegments(new Uint8Array(base));
    expect(segments.length).toBeGreaterThan(0);
    expect(segments[0].data).toBeInstanceOf(Uint8Array);
  });

  it.each([
    ["Exif", 0xe1, exifPayload],
    ["XMP", 0xe1, xmpPayload],
    ["IPTC", 0xed, iptcPayload],
    ["C2PA/JUMBF", 0xeb, jumbfPayload],
  ])("detects %s", async (label, marker, payload) => {
    const tainted = injectJpegSegment(await createBaseJpeg(), marker, payload);
    expect(findJpegMetadataSegments(new Uint8Array(tainted))).toContain(label);
  });

  it("detects every kind in the synthetic tainted JPEG", async () => {
    const found = findJpegMetadataSegments(new Uint8Array(await createSyntheticTaintedJpeg()));
    expect(found).toEqual(expect.arrayContaining(["Exif", "XMP", "IPTC", "C2PA/JUMBF"]));
  });

  it("passes the output of sanitizeImageBuffer", async () => {
    const result = await sanitizeImageBuffer(await createSyntheticTaintedJpeg(), { format: "jpeg" });
    expect(findJpegMetadataSegments(new Uint8Array(result.sanitized_buffer))).toEqual([]);
  });

  it("returns nothing for bytes that are not a JPEG", () => {
    expect(findJpegMetadataSegments(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toEqual([]);
  });

  it("does not import sharp, server-only or node:* in the module", async () => {
    const fs = await import("node:fs");
    const source = fs.readFileSync("src/lib/jpeg-metadata.ts", "utf8");
    expect(source).not.toMatch(/from\s+["'](sharp|server-only|node:[^"']+)["']/);
  });
});
