# 04: Lock Image2Image Scene Workflow, Provider Defaults & Metadata Cleaning UX

Type: `grilling`
Label: `wayfinder:grilling`
Status: `resolved`
Blocked by: 01, 02

## Question

Using the pricing benchmarks from [01: Investor Cost & Unit Economics Benchmark](./01-investor-unit-economics-and-api-pricing.md) and the technical forensics from [02: Image2Image Product Preservation & AI Metadata/C2PA Sanitization Forensics](./02-image2image-product-preservation-and-metadata-forensics.md), decide:

1. Which Image2Image mode(s) should be built into the v1 Studio UI for products like phone cases (e.g., AI Scene Edit vs. Background-Removed Composite + AI Scene, preset scene templates vs. custom prompts, default provider choice between GPT Image and NanoBanana)?
2. How many `Scene Variants` should be generated per batch by default, and how should the Operator select, compare, and approve them?
3. When and how should the AI Metadata Scrubber run (automatically on every generated `Scene Variant` before saving to storage, on final export/download, or with an interactive "Metadata Inspector / Clean Badge" in the UI so the Operator can verify zero EXIF/C2PA data)?
4. Do we need a quick throwaway `prototype` ticket to test phone-case scene generation before writing the final spec, or are the research findings sufficient to go straight to spec?

## Answer

1. **Dual-Provider Adapter + Strict Product Lock**: Support both **OpenAI `gpt-image-1.5` / `gpt-image-1`** (`input_fidelity: "high"`) and **Google NanoBanana (`gemini-2.5-flash-image`)** in the UI, with **OpenAI `gpt-image-1.5` (`input_fidelity: "high"`) as the default** (for maximum product geometry accuracy and zero SynthID pixel steganography), NanoBanana as a 1-click alternative, and an optional **`Strict Product Lock`** (`sharp.composite()`) toggle for 1:1 original product pixel overlay.
2. **Scene Presets & Batch Size**: Include 1-click **`Scene Presets`** (*Studio Hero on Marble/Wood*, *Hand-Held Lifestyle*, *Aesthetic Desk Flat-Lay*, *Warm Daily Context*) plus a custom prompt override, defaulting to generating up to **4 `Scene Variants` (`1024×1024`) per product**.
3. **Scrub-on-Save + Verification Badge + Standalone Cleaner**: Every generated `Scene Variant` is automatically scrubbed via two-step `sharp` raw-pixel re-encoding (`sharp(buf).rotate().toColorspace('srgb').raw().toBuffer()` → fresh container without `.withMetadata()`) **before being written to cloud storage**. Image cards display a **"🛡️ Clean: 0 EXIF / 0 C2PA"** verification badge, and the Studio includes a standalone **Quick Metadata Cleaner** dropzone for external images.
4. **No Separate Prototype Ticket Needed**: Skip a standalone throwaway prototype and fold all Image2Image + Metadata Scrubber specifications directly into `.scratch/etsy-fullstack-studio/spec.md`.
