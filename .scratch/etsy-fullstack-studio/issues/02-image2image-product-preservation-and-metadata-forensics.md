# 02: Image2Image Product Preservation & AI Metadata/C2PA Sanitization Forensics

Type: `research`
Label: `wayfinder:research`
Status: `resolved`
Blocked by: None

## Question

How should we architect the **Image2Image Studio** and the **AI Metadata Scrubber** to guarantee both high physical product accuracy (e.g., phone cases, mugs, crafts) and 100% clean image files on export? Specifically investigate against primary technical sources:

1. **Image2Image Product Preservation (`gpt-image-1` vs. NanoBanana `gemini-2.5-flash-image`)**:
   - How does OpenAI's `/v1/images/edits` endpoint with `gpt-image-1` handle multi-image reference inputs, alpha masks, `input_fidelity` (high vs. low), and background replacement without warping fine product details (such as phone camera cutouts or printed patterns)?
   - How does Google Gemini's `gemini-2.5-flash-image` (NanoBanana) handle conversational/single-turn image-to-image editing when given a reference product image and a scene prompt?
   - When should we use **pure AI scene editing** vs. **background removal + AI scene generation + Sharp compositing** for strict 1:1 product geometry preservation?
2. **AI Image Metadata, Provenance & C2PA Forensics**:
   - What exact metadata chunks and provenance signatures do OpenAI (`gpt-image-1` / DALL-E) and Google (`gemini-2.5-flash-image` / Imagen) embed in output files? (e.g., C2PA / JUMBF `caBX` / APP11 segments in JPEG/WebP, PNG `caBX` / `tEXt` / `iTXt` / `eXIf` / `zTXt` chunks, XMP `DigitalSourceType` `trainedAlgorithmicMedia`, IPTC credit lines).
   - How does Node.js `sharp` behave by default when re-encoding an image buffer (e.g., `sharp(inputBuffer).rotate().toFormat('jpeg', { quality: 95 }).toBuffer()`)? Does `sharp` strip all EXIF, XMP, IPTC, ICC, and C2PA/JUMBF chunks by default when `.withMetadata()` is omitted, and how can we verify zero metadata leakage in automated tests?
   - What is the distinction between **file-level metadata/C2PA manifests** (100% removable via pixel buffer re-encoding) and **imperceptible pixel-level watermarks** (such as Google SynthID), and how does OpenAI vs. Google differ here?

## Answer

Full primary-source investigation and reference implementation details are documented in [`../research/02-image2image-product-preservation-and-metadata-forensics.md`](../research/02-image2image-product-preservation-and-metadata-forensics.md).

### Summary of Key Findings

1. **OpenAI `gpt-image-1` / `gpt-image-1.5` (`/v1/images/edits`)**:
   - Accepts up to **16 reference images** (`image[]`) and an optional PNG alpha `mask` (where transparent pixels `alpha=0` mark regions to replace and opaque pixels `alpha=255` preserve the source image).
   - **`input_fidelity` defaults to `"low"`** on `gpt-image-1`; our **Image Provider Adapter** must explicitly pass **`input_fidelity="high"`** to preserve fine product geometry, logos, printed patterns, and phone camera cutouts.
   - Supported output dimensions are `"1024x1024"` (1:1), `"1536x1024"` (3:2), `"1024x1536"` (2:3), or `"auto"`, with `output_format` in `"png"`, `"jpeg"`, or `"webp"`.
2. **Google Gemini `gemini-2.5-flash-image` (NanoBanana) & `gemini-3-pro-image-preview` (NanoBanana Pro)**:
   - Uses `models.generateContent` (`responseModalities: ["IMAGE"]`) with inline reference product images and text instructions, supporting 10 `aspectRatio` presets and `1K`/`2K`/`4K` resolutions (on Pro).
   - Because Gemini performs mask-free full-canvas semantic decoding, every pixel is re-synthesized—producing superior ambient lighting and reflections, but risking subtle micro-geometry drift on strict hardware cutouts unless paired with compositing.
3. **Dual-Mode Product Preservation Architecture**:
   - **Mode A (High-Fidelity AI Scene Editing)**: Uses `gpt-image-1` (`input_fidelity="high"`, plus optional inverted alpha mask) or `gemini-2.5-flash-image` for angled lifestyle scenes and natural prop/hand interaction.
   - **Mode B (Strict 1:1 Cutout + AI Scene Backdrop + `sharp` Compositing)**: When `strictProductPreservation` is enabled for orthographic/flat products (phone cases, prints, mugs), overlays the exact **Source Product** alpha cutout onto the AI-generated scene via `sharp.composite()`, retaining AI shadows/backgrounds while guaranteeing **100% bit-exact product pixels**.
4. **AI Metadata, C2PA Provenance & `sharp` Sanitization**:
   - **Embedded Chunks**: OpenAI embeds **C2PA Content Credentials** inside **JUMBF** (`ISO/IEC 19566-5`) boxes (`APP11` `0xFFEB` segments in JPEG, `caBX` chunks in PNG, `C2PA` RIFF chunks in WebP). Google embeds **IPTC/XMP `DigitalSourceType`** (`trainedAlgorithmicMedia` / `compositeWithTrainedAlgorithmicMedia`), IPTC credit lines, C2PA manifests, and **Google SynthID**.
   - **`sharp` Default Stripping**: Omitting `.withMetadata()` and `.keepMetadata()` (and round-tripping through `.raw().toBuffer()` into a fresh `sharp(data, { raw })` encoder) strips **100% of file-level metadata**, including `EXIF`, `XMP`, `IPTC`, `ICC`, PNG `tEXt`/`iTXt`/`zTXt`/`eXIf`/`caBX` chunks, and JPEG/WebP `APP11`/`C2PA` JUMBF manifests.
   - **Container Metadata vs. Pixel Steganography**: OpenAI (`gpt-image-1`) relies on C2PA container metadata rather than SynthID, so `sharp` pixel re-encoding produces a 100% provenance-free file. Google additionally embeds **SynthID** into the pixel values (which survives re-encoding, though it is undetectable by standard EXIF/C2PA/marketplace metadata scanners).
