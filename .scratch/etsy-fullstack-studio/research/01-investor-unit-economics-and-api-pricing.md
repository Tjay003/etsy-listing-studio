# 01: Investor Cost & Unit Economics Benchmark (Image Generation, Vision Copywriting & Cloud Hosting)

**Research Ticket:** [01-investor-unit-economics-and-api-pricing.md](../issues/01-investor-unit-economics-and-api-pricing.md)  
**Date:** 2026-11-10  
**Scope:** Primary-source unit economics and infrastructure cost model for the multi-tenant **Etsy Listing Studio** across MVP build/launch, **100**, **1,000**, and **10,000** `Source Products` processed per month.

---

## Executive Summary for Investors

1. **Upfront Build & MVP Launch Cost ($0–$30/mo):**
   - **Development / Internal Alpha:** **$0/mo** to **$5/mo** fixed cost using **Supabase Free Tier** ($0/mo for 50,000 MAUs, 500 MB Postgres DB, 1 GB Storage) + **Vercel Hobby** ($0/mo) or **Railway Hobby** ($5/mo credit included).
   - **Production Multi-Tenant Launch:** **$30–$45/mo** fixed base cost (**Supabase Pro** at $25/mo + **Railway Hobby/Pro** at $5–$20/mo or **Vercel Pro** at $20/mo).
2. **Per-Product Variable AI Unit Cost (1 Vision Copywriting Run + 4 Generated `Scene Variants`):**
   - **Vision Copywriting (`Evidence Ledger` + `Listing Draft`):** **$0.0034 – $0.0052 per product** using `gemini-2.5-flash` or `gpt-4.1-mini` to inspect 4–8 `Source Product` images (or 1 Sharp contact sheet + 2 hero images) and output ~1,000 structured JSON tokens.
   - **4x Image2Image `Scene Variants` (1024×1024):**
     - **Google NanoBanana (`gemini-2.5-flash-image`):** **$0.039 per image** × 4 = **$0.156/product** → **~$0.160 total AI cost per product**.
     - **OpenAI `gpt-image-1` (Medium Quality):** **$0.051 per image** ($0.042 output + ~$0.009 image/text input) × 4 = **$0.204/product** → **~$0.209 total AI cost per product** (or **$0.171/product** on `gpt-image-1.5` Medium).
     - **OpenAI `gpt-image-1` (High Quality):** **$0.176 per image** ($0.167 output + ~$0.009 image/text input) × 4 = **$0.704/product** → **~$0.709 total AI cost per product** (or **$0.567/product** on `gpt-image-1.5` High).
     - **Economy Draft Mode (`gpt-image-1-mini` Medium):** **$0.014 per image** × 4 = **$0.056/product** → **~$0.060 total AI cost per product**.
3. **Total All-In Monthly Budget (Fixed Infra + Variable AI):**
   - **100 Products/mo:** **$16 – $21/mo** on Free/Hobby tiers (or **$46 – $51/mo** on Production Pro stack).
   - **1,000 Products/mo:** **$190 – $239/mo** all-in (including Supabase Pro $25 + Railway $5–$20).
   - **10,000 Products/mo:** **$1,645 – $2,135/mo** all-in (only **$0.16 – $0.21 per full Etsy product listing**).

---

## 1. Image2Image Generation APIs (`Image Provider Adapter` Unit Costs)

In the Etsy Listing Studio, the `Image Provider Adapter` sends 1–2 reference `Source Product` images plus a scene/lifestyle prompt to generate each `Scene Variant`. Therefore, every image-to-image call incurs **input token costs** (text prompt + reference product image) plus **output image generation costs**.

### 1.1 OpenAI Image Models (`gpt-image-1`, `gpt-image-1.5`, `gpt-image-1-mini`)

OpenAI bills image generation via a hybrid model: token-based billing for text and reference image inputs, plus a fixed token/dollar rate per generated output image determined by quality tier (`low`, `medium`, `high`) and dimensions (`1024x1024`, `1024x1536`, `1536x1024`).

#### Underlying Token Rates
| Model | Text Input Rate | Image Input Rate | Image Output Rate | Reference Input Cost (1× `1024x1024` High-Detail Image = 765 img tokens + 250 text tokens) |
| :--- | :--- | :--- | :--- | :--- |
| **`gpt-image-1`** | $5.00 / 1M tokens | $10.00 / 1M tokens | $40.00 / 1M tokens | **$0.0089** ($0.00765 img + $0.00125 text) |
| **`gpt-image-1.5`** | $5.00 / 1M tokens | $8.00 / 1M tokens | $32.00 / 1M tokens | **$0.0074** ($0.00612 img + $0.00125 text) |
| **`gpt-image-1-mini`** | $2.00 / 1M tokens | $2.50 / 1M tokens | $8.00 / 1M tokens | **$0.0024** ($0.00191 img + $0.00050 text) |

#### Output Cost Per Generated `Scene Variant` (Excluding & Including Reference Image Input)
| Model | Quality Tier | Square (`1024×1024`) Output | Portrait (`1024×1536`) / Landscape (`1536×1024`) Output | **All-In I2I Cost per `1024×1024` `Scene Variant`** (1 Ref Image In + 1 Scene Out) |
| :--- | :--- | :--- | :--- | :--- |
| **`gpt-image-1`** | **Low** | $0.011 | $0.016 | **$0.020** |
| **`gpt-image-1`** | **Medium** *(Recommended)* | $0.042 | $0.063 | **$0.051** |
| **`gpt-image-1`** | **High** | $0.167 | $0.250 | **$0.176** |
| **`gpt-image-1.5`** | **Low** | $0.009 | $0.013 | **$0.016** |
| **`gpt-image-1.5`** | **Medium** *(Recommended)* | $0.034 | $0.050 | **$0.041** |
| **`gpt-image-1.5`** | **High** | $0.133 | $0.200 | **$0.140** |
| **`gpt-image-1-mini`** | **Low** | $0.005 | $0.006 | **$0.007** |
| **`gpt-image-1-mini`** | **Medium** | $0.011 | $0.015 | **$0.013** |
| **`gpt-image-1-mini`** | **High** | $0.036 | $0.052 | **$0.038** |

---

### 1.2 Google Gemini Image Generation (NanoBanana & Imagen 3)

Google's native multimodal image editing model **`gemini-2.5-flash-image`** (codenamed *NanoBanana*) is purpose-built for subject-preserving image-to-image scene placement and is priced directly on the Gemini API token ledger.

| Model | API Model ID | Input Cost (Text + Ref Image) | Output Token Rate & Per-Image Consumption | **All-In I2I Cost per `1024×1024` `Scene Variant`** |
| :--- | :--- | :--- | :--- | :--- |
| **Google NanoBanana** | `gemini-2.5-flash-image` | **$0.30 / 1M tokens** (~810 tokens for 1 ref image + text = **$0.00024**) | **$30.00 / 1M output tokens**; consumes fixed **1,290 tokens** per image up to `1024×1024` ($0.0387) | **$0.039** |
| **Gemini 3 Pro Image** | `gemini-3-pro-image-preview` | **$2.00 / 1M tokens** (560 tokens/ref image = **$0.00112**) | **1,120 output tokens** (~$0.134 at 1K/2K) to **2,000 tokens** (~$0.240 at 4K) | **$0.135** (1K/2K) / **$0.241** (4K) |
| **Google Imagen 3** | `imagen-3.0-generate-002` | Included in flat per-image fee | Flat fee per generated image ($0.02 Fast / **$0.03 Standard** / $0.04 Ultra) | **$0.030** *(Primarily text-to-image / mask editing)* |

> **Architectural Takeaway:** Google NanoBanana (`gemini-2.5-flash-image`) charges only **$0.00024** to ingest a reference `Source Product` photo (nearly **37× cheaper** on input tokens than `gpt-image-1`) and **$0.0387** per output image, yielding a predictable **$0.039 per `Scene Variant`**. Pairing `gemini-2.5-flash-image` ($0.039) with OpenAI `gpt-image-1` / `gpt-image-1.5` Medium ($0.041–$0.051) behind our `Image Provider Adapter` keeps per-scene generation firmly in the **$0.039–$0.051** range.

---

## 2. Vision-First Zero-Fluff Copywriting APIs (`Evidence Ledger` & `Listing Draft`)

To eliminate AI hallucinations and generic marketing fluff, the copywriting pipeline inspects **4–8 `Source Product` images** (or **1 Sharp contact sheet** combining `variation`/`description` images + **2 full-resolution `main` images** = 3 high-detail image inputs) alongside raw supplier specifications (~1,500 text tokens), extracting a factual `Evidence Ledger` and an Etsy-compliant `Listing Draft` (~1,000 structured JSON output tokens).

### Vision Copywriting Per-Product Cost Breakdown

| Model | Input Token Rate | Output Token Rate | Token Consumption per Product (6 Product Images + 1,500 Text Tokens In → 1,000 JSON Tokens Out) | **Cost per Product (6 Raw Images)** | **Cost per Product (Sharp Contact Sheet + 2 Hero Images)** |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`gemini-2.5-flash`** | $0.30 / 1M | $2.50 / 1M | ~3,048 input tokens (6 × 258 img + 1,500 text) + 1,000 JSON output tokens (+ ~500 thinking tokens) | **$0.0047** | **$0.0034** |
| **`gpt-4.1-mini`** | $0.40 / 1M | $1.60 / 1M | ~8,900 input tokens (6 images w/ 1.62× patch multiplier + 1,500 text) + 1,000 JSON output tokens | **$0.0052** | **$0.0031** |
| **`gpt-4o-mini`** | $0.15 / 1M | $0.60 / 1M | *Note:* Applies a 33.33× multiplier to image tiles (25,500 billed tokens per `1024×1024` image = $0.0038/img) | **$0.0238** | **$0.0123** |

> **Architectural Takeaway:** Vision copywriting is an **order of magnitude cheaper** than image generation—costing Less than **half a cent ($0.0034–$0.0052) per product** on `gemini-2.5-flash` or `gpt-4.1-mini`. Even at 10,000 products/month, the entire vision copywriting bill is only **$34–$52/month**.

---

## 3. Cloud Hosting, Auth, Database & Asset Storage

### 3.1 Supabase Tier Comparison (Free vs. $25/mo Pro)

Supabase provides multi-tenant authentication (`Operator` login & `Workspace` RLS), PostgreSQL metadata storage (`Shop Profiles`, `Source Products`, `Evidence Ledgers`, `Listing Drafts`), and S3-backed Object Storage (`Source Product` images, `Scene Variants`, and `Sanitized Assets`).

| Resource / Feature | **Supabase Free Plan ($0 / mo)** | **Supabase Pro Plan ($25 / mo base)** | **Pro Overage Rate** |
| :--- | :--- | :--- | :--- |
| **Compute Credit Included** | Shared CPU/RAM (auto-pauses after 7 days inactivity) | **$10/mo compute credit included** (covers 1 always-on Micro instance) | Scales by instance size if upgraded |
| **Monthly Active Users (MAU)** | **50,000 MAUs** | **100,000 MAUs** | $0.00325 / additional MAU |
| **Postgres Database Size** | **500 MB** | **8 GB** | $0.125 / GB / month |
| **File Storage (Buckets)** | **1 GB** | **100 GB** | $0.0213 / GB / month |
| **Egress Bandwidth** | **10 GB** (5 GB uncached + 5 GB cached CDN) | **250 GB** | $0.09 / GB |
| **Automated Backups** | None | Daily backups (7-day retention) | Point-in-Time Recovery (PITR) optional |

#### Asset Storage & Egress Math per `Source Product`
- **Ingested Supplier Assets:** ~6 images × 300 KB (WebP/JPEG) = **1.8 MB**
- **Generated `Scene Variants` + `Sanitized Assets`:** 4 `Scene Variants` (PNG/WebP) + 4 `Sanitized Assets` (clean re-encoded JPEG ~450 KB each) = **~3.6 MB**
- **Total Storage Footprint per Product:** **~5.4 MB per `Source Product`**
  - **At 100 products:** `0.54 GB` → **Fits inside Supabase Free Tier (1 GB limit) at $0/mo.**
  - **At 1,000 products:** `5.4 GB` → Uses **5.4%** of Supabase Pro's included 100 GB quota (**$0 overage**).
  - **At 10,000 products:** `54.0 GB` → Uses **54.0%** of Supabase Pro's included 100 GB quota (**$0 overage**). Even if an `Operator` keeps 20,000 historical products (108 GB), the 8 GB storage overage costs just **$0.17/month** (`8 GB × $0.0213`).

---

### 3.2 Next.js + `sharp` Compute Hosting (Vercel vs. Railway)

Our backend performs CPU-intensive `sharp` operations (contact-sheet assembly, pixel-level re-encoding to strip C2PA/EXIF metadata for `Sanitized Assets`, and ZIP bundling) alongside 15–45 second image-to-image API calls.

| Dimension | **Vercel Hobby ($0/mo)** | **Vercel Pro ($20/mo per seat)** | **Railway Hobby ($5/mo)** | **Railway Pro ($20/mo per workspace)** |
| :--- | :--- | :--- | :--- | :--- |
| **Base Price & Credits** | **$0/mo** (Non-commercial / prototype only) | **$20/mo per team member** (includes $20 usage credit) | **$5/mo** (includes $5 usage credit; covers ~1 small container) | **$20/mo** (includes $20 credit; unlimited team seats) |
| **Request / Function Timeout** | **300 seconds** (5 min) | **300s default / up to 800s** | **Unlimited** (persistent container) | **Unlimited** (persistent container) |
| **`sharp` Image Pipeline** | Bundled in serverless functions (250 MB bundle cap; billed by active CPU-sec & memory) | Same as Hobby with higher memory allocation | Native Linux container execution; **zero per-image transformation fees** | Native Linux container + vertical scaling up to 32 vCPU / 32 GB RAM |
| **Long-Running Batch Jobs** | Requires external queue (Inngest / Upstash / Vercel Workflows) | Requires external queue for multi-minute batches | Can run in-process worker / BullMQ / Postgres queue continuously 24/7 | Ideal for multi-worker concurrency at 10,000 products/mo |

> **Hosting Recommendation:**
> - **MVP / 100 Products:** **Vercel Hobby ($0/mo)** or **Railway Hobby ($5/mo)** paired with **Supabase Free ($0/mo)** gives a **$0–$5/mo** launchpad.
> - **1,000 to 10,000 Products:** **Railway ($5–$20/mo)** (or Vercel Pro $20/mo + Railway worker) paired with **Supabase Pro ($25/mo)** avoids serverless timeouts during bulk `Scene Variant` generation and eliminates per-image `sharp` transformation fees.

---

## 4. Total Investor Spend Summary Tables

### 4.1 Upfront Setup & Monthly Fixed Infrastructure Tiers

| Stage | Target Volume | Supabase Tier | Next.js + `sharp` Hosting | Domain & Chrome Web Store Fee | **Monthly Fixed Base Cost** | **One-Time Upfront Setup Cost** |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Stage 0: MVP / Internal Alpha** | 0 – 100 products/mo | Supabase Free ($0) | Vercel Hobby ($0) or Railway Hobby ($5) | $5.00 one-time Google Chrome Web Store developer registration | **$0 – $5 / mo** | **$5 one-time** (+ ~$12/yr domain) |
| **Stage 1: Commercial Launch** | 100 – 2,500 products/mo | Supabase Pro ($25) | Railway Hobby/Pro ($5–$20) or Vercel Pro ($20) | Included | **$30 – $45 / mo** | **$0 incremental** |
| **Stage 2: High-Volume Scale** | 2,500 – 10,000+ products/mo | Supabase Pro ($25 + ~$15 egress/compute buffer) | Railway Pro ($20–$35 container resources) | Included | **$60 – $75 / mo** | **$0 incremental** |

---

### 4.2 Per-Product Unit Economics (1 Vision Copywriting Run + 4 `Scene Variants` per Product)

Assuming every `Source Product` undergoes **1 Vision Copywriting pass** (`Evidence Ledger` + `Listing Draft`) and generates **4 Image2Image `Scene Variants`** (`1024×1024`) plus 4 `Sanitized Assets` (`sharp` re-encoding = $0 API cost):

| Provider Stack | Vision Copywriting Cost (1 Run) | Image2Image Cost (4 `Scene Variants` @ `1024×1024`) | **Total Variable AI Cost per Product** |
| :--- | :--- | :--- | :--- |
| **Option A: Google NanoBanana Standard** (`gemini-2.5-flash` + 4× `gemini-2.5-flash-image`) | $0.004 | 4 × $0.039 = $0.156 | **$0.160 / product** |
| **Option B: OpenAI GPT-Image-1.5 Medium** (`gpt-4.1-mini` + 4× `gpt-image-1.5` Medium) | $0.005 | 4 × $0.041 = $0.164 | **$0.169 / product** |
| **Option C: OpenAI GPT-Image-1 Medium** (`gpt-4.1-mini` + 4× `gpt-image-1` Medium) | $0.005 | 4 × $0.051 = $0.204 | **$0.209 / product** |
| **Option D: Hybrid Hero + Lifestyle** (1× `gpt-image-1` High Hero + 3× NanoBanana Scenes + `gemini-2.5-flash`) | $0.004 | (1 × $0.176) + (3 × $0.039) = $0.293 | **$0.297 / product** |
| **Option E: OpenAI GPT-Image-1 High** (`gpt-4.1-mini` + 4× `gpt-image-1` High) | $0.005 | 4 × $0.176 = $0.704 | **$0.709 / product** |
| **Option F: Economy Fast Preview** (`gemini-2.5-flash` + 4× `gpt-image-1-mini` Medium) | $0.004 | 4 × $0.013 = $0.052 | **$0.056 / product** |

*(Note: If an `Operator` generates 3 `Scene Variants` per product instead of 4, Option A drops to **$0.121/product**; if 5 `Scene Variants` per product, Option A is **$0.199/product**.)*

---

### 4.3 Total Monthly Spend Projections at 100, 1,000, and 10,000 Products/Month

The table below gives the investor an exact, all-in monthly budget (combining **Fixed Cloud Infrastructure** + **Variable AI API Spend**) across the three production volume milestones:

| Cost Component | **MVP / 100 Products / Mo** *(Free/Hobby Infra)* | **100 Products / Mo** *(Production Pro Infra)* | **1,000 Products / Mo** *(Production Pro Infra)* | **10,000 Products / Mo** *(Scale Pro Infra)* |
| :--- | :--- | :--- | :--- | :--- |
| **Fixed Infrastructure** (Supabase + Next.js/Railway) | **$0 – $5 / mo** *(Supabase Free + Vercel/Railway Hobby)* | **$30 – $45 / mo** *(Supabase Pro $25 + Hosting $5–$20)* | **$30 – $45 / mo** *(5.4 GB storage used of 100 GB quota)* | **$60 – $75 / mo** *(54 GB storage used of 100 GB quota)* |
| **Vision Copywriting AI** (`gemini-2.5-flash` / `gpt-4.1-mini`) | **$0.40 – $0.52** | **$0.40 – $0.52** | **$4.00 – $5.20** | **$40.00 – $52.00** |
| **Image Generation AI (4 `Scene Variants` / product):** | | | | |
| • **With Google NanoBanana (`gemini-2.5-flash-image`)** | $15.60 | $15.60 | $156.00 | $1,560.00 |
| • **With OpenAI `gpt-image-1.5` (Medium)** | $16.40 | $16.40 | $164.00 | $1,640.00 |
| • **With OpenAI `gpt-image-1` (Medium)** | $20.40 | $20.40 | $204.00 | $2,040.00 |
| • **With Hybrid (1 High Hero + 3 NanoBanana)** | $29.30 | $29.30 | $293.00 | $2,930.00 |
| • **With OpenAI `gpt-image-1` (High)** | $70.40 | $70.40 | $704.00 | $7,040.00 |
| **TOTAL MONTHLY SPEND (NanoBanana Stack)** | **$16.00 – $21.00 / mo** | **$46.00 – $61.00 / mo** | **$190.00 – $205.00 / mo** | **$1,660 – $1,675 / mo** |
| **TOTAL MONTHLY SPEND (OpenAI Medium Stack)** | **$20.92 – $25.92 / mo** | **$50.92 – $65.92 / mo** | **$239.20 – $254.20 / mo** | **$2,152 – $2,167 / mo** |
| **TOTAL MONTHLY SPEND (Hybrid Hero Stack)** | **$29.70 – $34.70 / mo** | **$59.70 – $74.70 / mo** | **$327.00 – $342.00 / mo** | **$3,030 – $3,045 / mo** |
| **All-In Blended Cost Per Listing (NanoBanana / OpenAI Med)** | **$0.16 – $0.26 / listing** | **$0.46 – $0.66 / listing** | **$0.19 – $0.25 / listing** | **$0.17 – $0.22 / listing** |

---

## 5. Primary Sources & Citations

1. **OpenAI Official API Pricing (`gpt-image-1`, `gpt-image-1.5`, `gpt-image-1-mini`, `gpt-4.1-mini`, `gpt-4o-mini`):**
   - OpenAI Pricing Documentation: [https://openai.com/api/pricing/](https://openai.com/api/pricing/) and [https://platform.openai.com/docs/pricing](https://platform.openai.com/docs/pricing)
   - OpenAI Image Generation & Token Cost Guide: [https://platform.openai.com/docs/guides/image-generation](https://platform.openai.com/docs/guides/image-generation)
2. **Google Gemini API & Vertex AI Official Pricing (`gemini-2.5-flash-image`, `gemini-2.5-flash`, `gemini-3-pro-image-preview`, `imagen-3`):**
   - Gemini Developer API Pricing: [https://ai.google.dev/gemini-api/docs/pricing](https://ai.google.dev/gemini-api/docs/pricing)
   - Google Developers Blog (`gemini-2.5-flash-image` / NanoBanana launch & $0.039 / 1,290 token pricing): [https://developers.googleblog.com/en/introducing-gemini-2-5-flash-image/](https://developers.googleblog.com/en/introducing-gemini-2-5-flash-image/)
3. **Supabase Official Pricing & Quotas (Free vs. Pro Plan):**
   - Supabase Pricing Page: [https://supabase.com/pricing](https://supabase.com/pricing)
   - Supabase Storage & Egress Billing Docs: [https://supabase.com/docs/guides/platform/manage-your-usage](https://supabase.com/docs/guides/platform/manage-your-usage)
4. **Next.js Compute Hosting (Vercel vs. Railway):**
   - Vercel Pricing & Function Duration Limits: [https://vercel.com/pricing](https://vercel.com/pricing) and [https://vercel.com/docs/functions/limitations](https://vercel.com/docs/functions/limitations)
   - Railway Pricing & Resource Metering: [https://railway.com/pricing](https://railway.com/pricing)
