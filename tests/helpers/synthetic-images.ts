import sharp from 'sharp';

/**
 * Creates a valid base JPEG buffer (32x32 red square).
 */
export async function createBaseJpeg(width = 32, height = 32): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 241, g: 100, b: 30 },
    },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/**
 * Creates a valid base PNG buffer (32x32 green square).
 */
export async function createBasePng(width = 32, height = 32): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 20, g: 83, b: 45, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

/**
 * Creates a valid base WebP buffer (32x32 blue square).
 */
export async function createBaseWebp(width = 32, height = 32): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 30, g: 64, b: 175 },
    },
  })
    .webp()
    .toBuffer();
}

/**
 * Injects JPEG APP segments right after the 0xFFD8 SOI marker.
 */
export function injectJpegSegment(jpegBuffer: Buffer, markerByte: number, payload: Buffer): Buffer {
  if (jpegBuffer[0] !== 0xff || jpegBuffer[1] !== 0xd8) {
    throw new Error('Not a valid JPEG buffer');
  }

  const length = payload.length + 2;
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = markerByte;
  header.writeUInt16BE(length, 2);

  const segment = Buffer.concat([header, payload]);
  return Buffer.concat([jpegBuffer.subarray(0, 2), segment, jpegBuffer.subarray(2)]);
}

/**
 * Injects multiple metadata segments into a JPEG buffer:
 * - APP11 (0xEB): C2PA / JUMBF manifest
 * - APP1 (0xE1): XMP with trainedAlgorithmicMedia
 * - APP1 (0xE1): EXIF header
 * - APP13 (0xED): IPTC Photoshop marker
 */
export async function createSyntheticTaintedJpeg(width = 48, height = 48): Promise<Buffer> {
  let buf = await createBaseJpeg(width, height);

  // 1. APP11 C2PA / JUMBF segment (0xFFEB)
  const c2paPayload = Buffer.from('JP\x00\x00jumbc2pa manifest store containing ContentCredentials and assertions', 'latin1');
  buf = injectJpegSegment(buf, 0xeb, c2paPayload);

  // 2. APP1 XMP segment with trainedAlgorithmicMedia
  const xmpPayload = Buffer.from(
    'http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"><Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia</Iptc4xmpExt:DigitalSourceType></rdf:Description></rdf:RDF></x:xmpmeta>',
    'utf-8',
  );
  buf = injectJpegSegment(buf, 0xe1, xmpPayload);

  // 3. APP1 EXIF segment
  const exifPayload = Buffer.concat([
    Buffer.from('Exif\x00\x00', 'latin1'),
    Buffer.from('II*\x00\x08\x00\x00\x00\x01\x001\x01\x02\x00\x07\x00\x00\x00OpenAI\x00', 'latin1'),
  ]);
  buf = injectJpegSegment(buf, 0xe1, exifPayload);

  // 4. APP13 IPTC Photoshop segment
  const iptcPayload = Buffer.from('Photoshop 3.0\x008BIM\x04\x04\x00\x00\x00\x00\x00\x1aMade with AI Generator', 'latin1');
  buf = injectJpegSegment(buf, 0xed, iptcPayload);

  return buf;
}

/**
 * Calculates CRC32 for PNG chunk.
 */
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    const byte = buf[i];
    crc ^= byte;
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Creates a PNG chunk with length, type, data, and crc.
 */
function makePngChunk(typeStr: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(typeStr, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcData = Buffer.concat([typeBuf, data]);
  const crcVal = crc32(crcData);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crcVal, 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Injects PNG chunks right after the IHDR chunk.
 */
export async function createSyntheticTaintedPng(width = 48, height = 48): Promise<Buffer> {
  const basePng = await createBasePng(width, height);

  // PNG magic: 8 bytes
  // IHDR chunk: 4 bytes len (13) + 4 bytes type + 13 bytes data + 4 bytes CRC = 25 bytes
  const ihdrEndOffset = 8 + 4 + 4 + 13 + 4; // 33

  // 1. caBX chunk (C2PA in PNG)
  const caBXData = Buffer.from('jumbc2pa ContentCredentials manifest store', 'latin1');
  const caBXChunk = makePngChunk('caBX', caBXData);

  // 2. iTXt chunk containing trainedAlgorithmicMedia XMP
  const itxtData = Buffer.concat([
    Buffer.from('XML:com.adobe.xmp\x00\x00\x00\x00\x00', 'latin1'),
    Buffer.from('<Iptc4xmpExt:DigitalSourceType>trainedAlgorithmicMedia</Iptc4xmpExt:DigitalSourceType>', 'utf-8'),
  ]);
  const itxtChunk = makePngChunk('iTXt', itxtData);

  // 3. tEXt chunk containing Prompt
  const textData = Buffer.from('prompt\x00masterpiece phone case mockup generated by AI', 'latin1');
  const textChunk = makePngChunk('tEXt', textData);

  // 4. eXIf chunk
  const exifData = Buffer.from('II*\x00\x08\x00\x00\x00\x00\x00', 'latin1');
  const exifChunk = makePngChunk('eXIf', exifData);

  const injected = Buffer.concat([caBXChunk, itxtChunk, textChunk, exifChunk]);

  return Buffer.concat([
    basePng.subarray(0, ihdrEndOffset),
    injected,
    basePng.subarray(ihdrEndOffset),
  ]);
}

/**
 * Creates a synthetic WebP with injected C2PA, EXIF, and XMP RIFF chunks.
 */
export async function createSyntheticTaintedWebp(width = 48, height = 48): Promise<Buffer> {
  const baseWebpWithExif = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 30, g: 64, b: 175 },
    },
  })
    .withMetadata({ exif: { IFD0: { Software: 'OpenAI gpt-image-1' } } })
    .webp()
    .toBuffer();

  const c2paChunkData = Buffer.from('jumbc2pa ContentCredentials RIFF manifest store', 'latin1');
  const c2paChunkHeader = Buffer.alloc(8);
  c2paChunkHeader.write('C2PA', 0, 4, 'ascii');
  c2paChunkHeader.writeUInt32LE(c2paChunkData.length, 4);
  const c2paChunk = Buffer.concat([
    c2paChunkHeader,
    c2paChunkData,
    c2paChunkData.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0),
  ]);

  const xmpChunkData = Buffer.from(
    '<Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia</Iptc4xmpExt:DigitalSourceType>',
    'utf-8',
  );
  const xmpChunkHeader = Buffer.alloc(8);
  xmpChunkHeader.write('XMP ', 0, 4, 'ascii');
  xmpChunkHeader.writeUInt32LE(xmpChunkData.length, 4);
  const xmpChunk = Buffer.concat([
    xmpChunkHeader,
    xmpChunkData,
    xmpChunkData.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0),
  ]);

  const out = Buffer.concat([baseWebpWithExif, c2paChunk, xmpChunk]);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
}

/** Phone-style JPEG: camera make and GPS in EXIF, stored sideways with orientation 6. */
export async function createGpsJpeg(width = 60, height = 40): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 120, g: 90, b: 60 } } })
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD0: { Make: 'PhoneCam' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '14/1 35/1 0/1' },
    })
    .jpeg()
    .toBuffer();
}
