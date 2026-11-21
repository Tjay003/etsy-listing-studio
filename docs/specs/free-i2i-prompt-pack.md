# Spec: Free Image-to-Image Prompt Pack & Batch Scrub Drop-Back

## Goal
Enable `$0` scene creation in `SceneStudioPane` (even when `AI_SCENES_ENABLED=false`) by having the local `cli_queue` worker scan the product's 48-tile contact sheet + specs, recommend Image-to-Image (I2I) prompts and reference images for external free generators (e.g., Google Flow, Gemini, ChatGPT), package them for drag-and-drop, and batch-scrub/import the generated results back into `scene_variants`.

---

## Locked Design Decisions

### 1. Trigger & Execution Engine
- **Dedicated button** in `SceneStudioPane`: **"Suggest I2I Prompts"** (runs independently of copywriting drafts so prompts can be regenerated without touching listing copy).
- Runs via the existing **`$0` `cli_queue` worker** (`src/cli/worker.ts`) using the 48-tile Sharp contact sheet + product specs/title.
- Persisted to the database (on the product/job record) so generated prompts and manual `Swap Image` overrides survive page reloads.

### 2. Two-Mode Prompt Output (Single CLI Scan)
One CLI scan outputs a structured JSON pack supporting both modes via a UI toggle in `SceneStudioPane`:
1. **`Google Flow (1 Image → 4 Scenes)`** *(default)*:
   - Picks the **single cleanest reference image** + **1 combined natural-language I2I prompt** (1–2 crisp sentences + 4 numbered scene variations) designed to generate 4 distinct Etsy scenes from a single upload.
   - **Download ZIP**: flat bundle containing `reference.jpg` + `prompt.txt` (zero duplicate images).
2. **`4 Separate Prompts`**:
   - Displays **4 individual prompt cards** (short natural-language I2I edit instructions), each paired with its recommended reference image thumbnail, `Copy Prompt`, and `Swap Image` picker.
   - **Download ZIP**: deduplicates shared reference images (so shared photos aren't duplicated) alongside `prompts.txt` / per-scene folders.

### 3. Batch Drop-Back, Metadata Scrubbing & Export
- A **multi-file batch dropzone** in `SceneStudioPane`:
  - Accepts all generated images dropped at once.
  - Auto-scrubs metadata (`sharp` EXIF/C2PA strip) in batch.
  - Saves each scrubbed image as an approved `scene_variant` on the product (included in `Listing Pack ZIP` / `Batch Pack` exports).
  - Provides a 1-click **"Download Clean Scenes (.zip)"** button right in `SceneStudioPane`.
