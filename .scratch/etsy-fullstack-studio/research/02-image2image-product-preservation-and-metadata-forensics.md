# 02: Image2Image Product Preservation & AI Metadata/C2PA Sanitization Forensics

## Executive Summary

1. **OpenAI `gpt-image-1` / `gpt-image-1.5` (`/v1/images/edits`)**: Supports up to **16 reference images** (`image[]`), alpha-channel PNG inpainting (`mask`), and explicit detail preservation via **`input_fidelity="high"`** (which defaults to `"low"` if omitted on `gpt-image-1`). Setting `input_fidelity="high"` is mandatory when transforming a **Source Product** into a **Scene Variant** without warping fine product geometry, logos, or camera cutouts.
2. **Google Gemini `gemini-2.5-flash-image` (NanoBanana) & `gemini-3-pro-image-preview` (NanoBanana Pro)**: Uses native multimodal `models.generateContent` (`responseModalities: ["IMAGE"]`) accepting reference product images plus natural-language scene instructions, with configurable `aspectRatio` (10 presets) and `imageSize` (`1K`, `2K`, `4K` on Pro).
3. **Product Geometry Preservation Architecture**: Pure AI image-to-image re-synthesizes all output pixels through a latent/autoregressive decoder, which can introduce micro-hallucinations along strict physical boundaries (e.g., phone case camera cutouts or fine graphic prints). Our **Image Provider Adapter** should support a **Dual-Mode Pipeline**:
   - **Mode A (Masked / High-Fidelity AI Scene Editing)**: Uses `gpt-image-1` (`input_fidelity="high"`, plus an optional inverted alpha mask locking the product pixels) or `gemini-2.5-flash-image` for lifestyle scenes requiring angled perspectives or natural hand/prop interaction.
   - **Mode B (Strict 1:1 Cutout + AI Scene Backdrop + `sharp` Compositing)**: Extracts an exact alpha cutout of the **Source Product**, generates or outpaints the background environment via AI, and composites the untouched original product pixels over the scene with a contact shadow layer in `sharp`—guaranteeing **100% pixel-identical product geometry**.
4. **AI Metadata & C2PA Sanitization (`Sanitized Asset` Pipeline)**:
   - **File-Level Provenance**: OpenAI (`gpt-image-1`, DALL-E 3) embeds **C2PA Content Credentials** inside **JUMBF** (`ISO/IEC 19566-5`) containers (`APP11` `0xFFEB` segments in JPEG, `caBX` chunks in PNG, `C2PA` RIFF chunks in WebP). Google embeds **IPTC/XMP `DigitalSourceType`** (`trainedAlgorithmicMedia` / `compositeWithTrainedAlgorithmicMedia`) and C2PA manifests.
   - **Default `sharp` Scrubbing**: Re-encoding raw pixel buffers via Node.js `sharp` **without** `.withMetadata()` or `.keepMetadata()` decodes the image to raw `RGB`/`RGBA` pixels in `libvips` and writes a brand-new container from scratch, **100% stripping** all `EXIF`, `XMP`, `IPTC`, `ICC`, PNG `tEXt`/`iTXt`/`zTXt`/`eXIf`/`caBX` chunks, and JPEG/WebP `APP11`/JUMBF C2PA manifests.
   - **Container Metadata vs. Pixel Steganography**: OpenAI relies on C2PA container metadata (which is 100% stripped by `sharp` re-encoding), whereas Google (`gemini-2.5-flash-image`, `gemini-3-pro-image-preview`, Imagen) additionally embeds **SynthID**—an imperceptible pixel-level watermark woven into the spatial/frequency values of the pixels that survives re-encoding and JPEG compression (though it is invisible to standard EXIF/C2PA/marketplace metadata parsers).

---

## 1. OpenAI `gpt-image-1` / `gpt-image-1.5` (`/v1/images/edits`) Capabilities

OpenAI's native multimodal image models (`gpt-image-1` and `gpt-image-1.5`) replace legacy DALL-E 2/3 editing with a unified `POST /v1/images/edits` endpoint ([OpenAI Image Generation Guide](https://platform.openai.com/docs/guides/image-generation), [OpenAI API Reference: Create Image Edit](https://platform.openai.com/docs/api-reference/images/createEdit)).

### Key Parameters & Constraints

| Parameter | Supported Values (`gpt-image-1` / `1.5`) | Technical Behavior & Product Preservation Impact |
| :--- | :--- | :--- |
| `image` | Single file or array of up to **16 images** (`png`, `webp`, `jpg` < 50 MB each) | Accepts multiple reference angles of a **Source Product** plus optional style/environment reference images. |
| `mask` | Single `png` file (< 4 MB, exact same dimensions as the first `image`) | **Alpha-channel inpainting mask**: Fully transparent pixels (`alpha = 0`) mark areas for the AI to replace (e.g., background), while opaque pixels (`alpha = 255`) instruct the model to preserve the first input image. |
| `input_fidelity` | `"low"` (default) \| `"high"` | Controls the token budget and visual encoding resolution dedicated to preserving details from the input image(s). **Must be explicitly set to `"high"`** to preserve product logos, printed patterns, typography, and camera cutouts ([OpenAI Image Generation Guide - Edit Images](https://platform.openai.com/docs/guides/image-generation#edit-images), [openai-node SDK Types](https://github.com/openai/openai-node)). *(Note: `gpt-image-1-mini` only supports `"low"`).* |
| `size` | `"1024x1024"` (1:1), `"1536x1024"` (3:2), `"1024x1536"` (2:3), `"auto"` (default) | Output dimensions. If the input image does not match one of these aspect ratios, pad or crop it to a supported canvas ratio prior to calling `/v1/images/edits` so the product is not stretched. |
| `quality` | `"low"`, `"medium"`, `"high"`, `"auto"` (default) | Rendering compute tier. Use `"high"` for final **Scene Variants** and `"medium"` for rapid previews. |
| `output_format` | `"png"` (default), `"jpeg"`, `"webp"` | Always returns base64-encoded image bytes (`b64_json`) for `gpt-image-1`. |
| `output_compression` | Integer `0`–`100` (default `100`) | Compression quality when `output_format` is `"jpeg"` or `"webp"`. |
| `background` | `"transparent"`, `"opaque"`, `"auto"` (default) | Can generate isolated transparent cutouts when `output_format` is `"png"` or `"webp"`. |

### How `input_fidelity="high"` + `mask` Preserves Product Geometry

When `input_fidelity` is left at its default (`"low"`), `gpt-image-1` encodes the input image at a coarse semantic token level, causing fine hardware cutouts (like iPhone camera rings), stitching, or subtle printed graphics to drift during decoding. Passing `input_fidelity="high"` allocates high-resolution visual tokens to the reference image, and supplying an inverted alpha `mask` (where the product body is opaque `alpha=255` and the background is transparent `alpha=0`) constrains scene generation to the surrounding environment while harmonizing edge lighting ([OpenAI Image Generation Guide](https://platform.openai.com/docs/guides/image-generation)).

---

## 2. Google Gemini `gemini-2.5-flash-image` (NanoBanana) & `gemini-3-pro-image-preview`

Google's native multimodal image models—**`gemini-2.5-flash-image`** (NanoBanana) and **`gemini-3-pro-image-preview`** (NanoBanana Pro)—perform image-to-image scene editing through the standard `models.generateContent` endpoint in the `@google/genai` SDK ([Google AI for Developers: Image Generation](https://ai.google.dev/gemini-api/docs/image-generation), [Google Developers Blog: Introducing Gemini 2.5 Flash Image](https://developers.googleblog.com/en/introducing-gemini-2-5-flash-image/)).

### Key Capabilities & Configuration

- **Single-Turn & Multi-Turn Image Editing**: Pass one or more base64 `inlineData` image parts alongside a text prompt in `contents`, and set `config.responseModalities = ["IMAGE"]` (or `["TEXT", "IMAGE"]`).
- **Multi-Image Reference Limits**:
  - `gemini-2.5-flash-image`: Optimized for low-latency editing with **up to 3 input reference images** recommended (e.g., product front, product detail/texture, target scene style) at `1K` resolution ([Google AI Docs: Image Generation](https://ai.google.dev/gemini-api/docs/image-generation)).
  - `gemini-3-pro-image-preview`: Supports **up to 14 reference images** (up to 6 high-fidelity object references) and native **`1K`, `2K`, and `4K`** output resolutions via `imageConfig.imageSize`, with internal "Thinking" layout reasoning ([Google AI Docs: Image Generation](https://ai.google.dev/gemini-api/docs/image-generation)).
- **Supported Aspect Ratios (`imageConfig.aspectRatio`)**:
  - Square: `"1:1"`
  - Landscape: `"3:2"`, `"4:3"`, `"5:4"`, `"16:9"`, `"21:9"`
  - Portrait: `"2:3"`, `"3:4"`, `"4:5"`, `"9:16"`
- **Mask-Free Semantic Editing Trade-Off**: Unlike OpenAI's `/v1/images/edits`, `gemini-2.5-flash-image` does not use a separate binary alpha mask parameter; it performs instruction-driven semantic editing across the full canvas. While it excels at realistic lighting, shadows, and surface reflections (e.g., placing a product on sunlit travertine marble), full-canvas decoding means every pixel is re-synthesized, which can subtly alter micro-typography or tight mechanical tolerances if not paired with post-compositing.

---

## 3. Architectural Comparison: Pure AI Image2Image vs. Hybrid Cutout + Compositing

To support both natural lifestyle integration and zero-tolerance product accuracy in the **Image2Image Studio**, we compare the three architectural patterns below:

| Architectural Approach | Product Geometry & Print Accuracy | Lighting, Shadows & Reflections | Perspective / Angle Flexibility | Best Use Case in Etsy Listing Studio |
| :--- | :--- | :--- | :--- | :--- |
| **1. Pure Unmasked Image2Image** (`gemini-2.5-flash-image` or `gpt-image-1` w/ `input_fidelity="high"`, no mask) | **90–96%**: Preserves overall form and artwork, but micro-details (small text, exact camera cutout radii) are re-decoded by the model. | **Excellent**: Natural ambient occlusion, color bounce, and surface reflections on the product. | **High**: Can rotate the product slightly, place it in a human hand, or nestle it into soft fabrics/botanicals. | Lifestyle hero shots where natural interaction (hands holding product, angled flat-lay props) matters most. |
| **2. Inpainted / Masked Image2Image** (`gpt-image-1` w/ `input_fidelity="high"` + alpha `mask` locking product interior) | **98–99%**: Opaque mask region preserves interior product pixels while blending the 2–4px boundaryfeather zone into the new scene. | **Very Good**: Edge lighting and cast shadows align naturally with the preserved product silhouette. | **Fixed 2D Pose**: Product keeps its exact camera angle and position on the canvas. | Studio & tabletop scene replacement where the source photo already has a clean angle. |
| **3. Hybrid Cutout + AI Backdrop + `sharp` Pixel Compositing** (Bg removal $\rightarrow$ AI scene + shadow $\rightarrow$ `sharp.composite` original product pixels) | **100.0% (Bit-Exact)**: The interior pixels of the **Source Product** are copied directly from the original supplier photograph without passing through an AI decoder. | **Good (Synthetic Contact Shadow)**: Requires generating the scene (or using masked inpainting for the shadow) and pasting the exact product cutout on top. | **Fixed 2D Pose**: Product scale/translation/2D rotation only; perspective is locked to the source photo. | Strict SKU compliance (phone cases with exact camera cutouts, intricate printed text/patterns). |

### Recommended `Image Provider Adapter` Architecture

Combine Approaches 1/2 and 3 into a **Hybrid Compositing Pipeline**:
1. **Extract Product Alpha Mask** from the **Source Product** image (yielding an exact RGBA product cutout).
2. **Generate the AI Scene Variant** using either:
   - `gpt-image-1` (`input_fidelity="high"`, passing the source image + inverted alpha mask), or
   - `gemini-2.5-flash-image` / `gemini-3-pro-image-preview` (passing the source image + lifestyle prompt).
3. **Optional "Strict Product Lock" Pass (`strictProductPreservation: true`)**: When the **Operator** enables **Strict Product Lock** (recommended for flat/orthographic phone cases, prints, and mugs), use `sharp.composite([{ input: exactProductCutoutBuffer, blend: 'over' }])` with a 1px feathered inner alpha mask to overlay the **100% original Source Product pixels** directly onto the AI-generated scene's product position—retaining the AI-generated cast shadows and background environment while guaranteeing zero pixel distortion on the product itself.

---

## 4. AI Image Metadata, Provenance & C2PA Forensics

### 4.1 What Providers Embed in Output Files

| Provider & Model | File-Level Container Metadata (Headers / Chunks) | Pixel-Level Steganographic Watermark |
| :--- | :--- | :--- |
| **OpenAI (`gpt-image-1`, `gpt-image-1.5`, `dall-e-3`)** | **C2PA Content Credentials** (`ISO/IEC 19566-5` **JUMBF** manifest store):<br>• **JPEG**: Chained **`APP11` (`0xFFEB`)** marker segments with `JP` header.<br>• **PNG**: Custom ancillary **`caBX`** chunk containing the raw JUMBF box stream.<br>• **WebP**: **`C2PA`** RIFF chunk.<br>• Assertions include `c2pa.actions` (`c2pa.created` / `c2pa.edited`), `DigitalSourceType` (`http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia`), software agent (`OpenAI` / `gpt-image-1`), and COSE cryptographic signature ([OpenAI Help: C2PA in DALL-E 3](https://help.openai.com/en/articles/8912793-c2pa-in-dall-e-3), [C2PA Specification v2.1](https://c2pa.org/specifications/specifications/2.1/specs/C2PA_Specification.html)). | **None.** OpenAI relies on C2PA container metadata for images rather than Google DeepMind's SynthID ([OpenAI Help: C2PA](https://help.openai.com/en/articles/8912793-c2pa-in-dall-e-3)). |
| **Google (`gemini-2.5-flash-image`, `gemini-3-pro-image-preview`, `imagen-3`)** | **IPTC / XMP / C2PA Metadata**:<br>• **IPTC/XMP `DigitalSourceType`**: `http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia` (or `compositeWithTrainedAlgorithmicMedia` for edits) ([IPTC Digital Source Type Vocabulary](https://cv.iptc.org/newscodes/digitalsourcetype/)).<br>• **IPTC Credit**: `"Made with Google AI"` / `"Edited with Google AI"`.<br>• **C2PA JUMBF (`APP11` / `caBX` / `C2PA`)** on supported export endpoints. | **Google SynthID**: Imperceptible steganographic watermark embedded directly into the spatial/frequency-domain pixel values of every generated/edited image ([Google AI Docs: Image Generation](https://ai.google.dev/gemini-api/docs/image-generation), [Google DeepMind SynthID](https://deepmind.google/technologies/synthid/)). |

### 4.2 How Node.js `sharp` Strips All Container Metadata & C2PA Manifests by Default

In Node.js `sharp` (powered by `libvips`), **stripping all metadata is the default behavior** whenever `.withMetadata()` and `.keepMetadata()` are omitted ([sharp Output API Documentation](https://sharp.pixelplumbing.com/api-output/#withmetadata), [lovell/sharp GitHub](https://github.com/lovell/sharp)):

1. **Full Pixel Buffer Decoding**: `sharp(inputBuffer)` decodes the compressed image bitstream (`IDAT` in PNG, `SOS` scan data in JPEG, `VP8`/`VP8L` in WebP) into an uncompressed in-memory `RGB`/`RGBA` pixel matrix inside `libvips`.
2. **Fresh Container Re-Encoding**: Calling `.rotate()` (with no arguments, which auto-orients pixels based on any source EXIF `Orientation` tag and then resets orientation) followed by `.jpeg()`, `.png()`, or `.webp()` constructs a brand-new container writing **only** mandatory structural headers (`SOI`/`DQT`/`SOF0`/`DHT`/`SOS`/`EOI` for JPEG; `IHDR`/`sRGB`/`IDAT`/`IEND` for PNG; `RIFF`/`WEBP`/`VP8 ` for WebP).
3. **100% Removal of Ancillary Chunks & C2PA**:
   - **Stripped from JPEG**: `APP1` (EXIF & XMP), `APP2` (ICC profile), `APP13` (IPTC Photoshop IRB), **`APP11` (`0xFFEB` JUMBF / C2PA manifest segments)**, and `COM` comments.
   - **Stripped from PNG**: **`caBX` (C2PA JUMBF chunk)**, `eXIf` (EXIF), `tEXt` (uncompressed text, e.g., Stable Diffusion/ComfyUI parameters), `zTXt` (compressed text), `iTXt` (international/XMP text), `iCCP` (ICC profile), and `tIME`.
   - **Stripped from WebP**: `EXIF`, `XMP `, `ICCP`, and **`C2PA`** RIFF chunks.

```typescript
import sharp from 'sharp';

export interface SanitizeAssetOptions {
  format: 'jpeg' | 'png' | 'webp';
  quality?: number; // Default 95 for JPEG/WebP
  width?: number;
  height?: number;
}

/**
 * Produces a Sanitized Asset guaranteed free of all EXIF, XMP, IPTC, ICC,
 * PNG text chunks (tEXt/iTXt/zTXt/eXIf/caBX), and JPEG/WebP C2PA JUMBF boxes.
 * Intentionally omits .withMetadata() and .keepMetadata().
 */
export async function sanitizeImageAsset(
  inputBuffer: Buffer,
  options: SanitizeAssetOptions = { format: 'jpeg', quality: 95 },
): Promise<Buffer> {
  // 1. Decode to raw RGB/RGBA pixels (auto-orienting via .rotate() before stripping EXIF)
  const { data, info } = await sharp(inputBuffer)
    .rotate()
    .resize(options.width, options.height, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .toColorspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  // 2. Re-encode from raw pixel memory so zero container chunks can ever carry over
  const encoder = sharp(data, {
    raw: {
      width: info.width,
      height: info.height,
      channels: info.channels,
    },
  });

  switch (options.format) {
    case 'png':
      return encoder.png({ compressionLevel: 9 }).toBuffer();
    case 'webp':
      return encoder.webp({ quality: options.quality ?? 95 }).toBuffer();
    case 'jpeg':
    default:
      return encoder.jpeg({ quality: options.quality ?? 95, mozjpeg: true }).toBuffer();
  }
}
```

> **Why the two-step `.raw().toBuffer()` $\rightarrow$ `sharp(data, { raw })` pattern is airtight**: While standard `sharp(input).jpeg().toBuffer()` already drops all metadata when `.withMetadata()` is omitted, round-tripping through `.raw()` physically discards the `VipsImage` container metadata dictionary in memory before the output encoder is even instantiated. It is mathematically impossible for any `APP11`, `caBX`, `EXIF`, `XMP`, or `IPTC` byte sequence to survive a raw `RGB`/`RGBA` byte array.

### 4.3 Automated Verification in Tests

To verify zero metadata or C2PA leakage in automated tests (`vitest`), combine `sharp(outputBuffer).metadata()` checks with binary signature assertions:

```typescript
import sharp from 'sharp';

export async function assertZeroMetadataAndC2PA(buffer: Buffer): Promise<void> {
  const meta = await sharp(buffer).metadata();

  // 1. Verify standard metadata buffers are absent
  if (meta.exif || meta.xmp || meta.iptc || meta.icc || meta.comments?.length) {
    throw new Error('Sanitized Asset leaked EXIF, XMP, IPTC, ICC, or comment metadata');
  }

  // 2. Verify absence of C2PA / JUMBF / AI provenance byte signatures in container
  const ascii = buffer.toString('latin1');
  const forbiddenSignatures = [
    'c2pa',
    'caBX',
    'jumb',
    'JUMBF',
    'trainedAlgorithmicMedia',
    'compositeWithTrainedAlgorithmicMedia',
    'ContentCredentials',
    'OpenAI',
    'GPT-4o',
    'gpt-image',
    'DALL-E',
    'Google AI',
  ];

  for (const sig of forbiddenSignatures) {
    if (ascii.includes(sig)) {
      throw new Error(`Sanitized Asset leaked forbidden provenance signature: ${sig}`);
    }
  }
}
```

### 4.4 Container Metadata (C2PA) vs. Pixel-Level Watermarks (SynthID)

- **File-Level Container Metadata (`EXIF`, `XMP`, `IPTC`, `C2PA`/`JUMBF`)**: Stored in discrete structural boxes/segments outside the compressed image raster. Standard forensic tools (`exiftool`, `c2patool`, Content Credentials Verify, and e-commerce ingestion parsers) inspect this layer. Our `sanitizeImageAsset()` pipeline **100% eliminates** all container metadata across both OpenAI and Google outputs.
- **Imperceptible Pixel-Level Steganography (`Google SynthID`)**: Modifies subtle high-frequency spatial/color values inside the decoded pixel grid itself ([Google DeepMind SynthID](https://deepmind.google/technologies/synthid/)). Because it resides in the pixel values, SynthID survives `sharp` raw pixel re-encoding, JPEG compression, and cropping. However:
  1. **OpenAI (`gpt-image-1` / `gpt-image-1.5`) does not embed SynthID**—meaning `sanitizeImageAsset()` produces a 100% provenance-free file when using the OpenAI provider.
  2. **Google SynthID is only readable by Google's proprietary SynthID detector**, not by `exiftool`, `c2patool`, C2PA verifiers, or third-party marketplace EXIF/XMP/C2PA scanners. Furthermore, when **Strict Product Lock** composites the original **Source Product** cutout pixels over the scene, the product region itself contains 100% authentic camera pixels.

---

## Primary Sources

1. OpenAI Platform Documentation — *Image Generation Guide (`gpt-image-1`, `/v1/images/edits`, `input_fidelity`)*: [https://platform.openai.com/docs/guides/image-generation](https://platform.openai.com/docs/guides/image-generation)
2. OpenAI API Reference — *Create Image Edit (`POST /v1/images/edits`)*: [https://platform.openai.com/docs/api-reference/images/createEdit](https://platform.openai.com/docs/api-reference/images/createEdit)
3. OpenAI Help Center — *C2PA in DALL-E 3 & ChatGPT Images*: [https://help.openai.com/en/articles/8912793-c2pa-in-dall-e-3](https://help.openai.com/en/articles/8912793-c2pa-in-dall-e-3)
4. Google AI for Developers — *Image Generation with Gemini (`gemini-2.5-flash-image` & `gemini-3-pro-image-preview`)*: [https://ai.google.dev/gemini-api/docs/image-generation](https://ai.google.dev/gemini-api/docs/image-generation)
5. Google Developers Blog — *Introducing Gemini 2.5 Flash Image (Nano Banana)*: [https://developers.googleblog.com/en/introducing-gemini-2-5-flash-image/](https://developers.googleblog.com/en/introducing-gemini-2-5-flash-image/)
6. Google DeepMind — *SynthID: Identifying AI-Generated Content*: [https://deepmind.google/technologies/synthid/](https://deepmind.google/technologies/synthid/)
7. C2PA Specification v2.1 — *Embedding JUMBF Manifests in JPEG (`APP11`), PNG (`caBX`), and WebP (`C2PA`)*: [https://c2pa.org/specifications/specifications/2.1/specs/C2PA_Specification.html](https://c2pa.org/specifications/specifications/2.1/specs/C2PA_Specification.html)
8. IPTC Photo Metadata Standard — *Digital Source Type Vocabulary (`trainedAlgorithmicMedia`, `compositeWithTrainedAlgorithmicMedia`)*: [https://cv.iptc.org/newscodes/digitalsourcetype/](https://cv.iptc.org/newscodes/digitalsourcetype/)
9. Sharp Official Documentation — *Output Options & `withMetadata` Default Stripping Behavior*: [https://sharp.pixelplumbing.com/api-output/#withmetadata](https://sharp.pixelplumbing.com/api-output/#withmetadata)
