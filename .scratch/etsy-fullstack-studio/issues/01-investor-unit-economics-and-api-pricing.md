# 01: Investor Cost & Unit Economics Benchmark (Image Generation, Vision Copywriting & Cloud Hosting)

Type: `research`
Label: `wayfinder:research`
Status: `resolved`
Blocked by: None

## Question

What is the exact upfront setup cost, monthly fixed infrastructure cost, and variable per-listing AI cost at **100**, **1,000**, and **10,000** products for the full-stack Etsy Listing Studio so the investor has a concrete, citation-backed budget? Specifically investigate primary official pricing docs for:

1. **Image2Image Generation APIs**:
   - **OpenAI Image Models** (`gpt-image-1` / `gpt-image-1.5` / `gpt-image-1-mini`): Exact cost per input image + output image at Low, Medium, and High quality (1024x1024, 1024x1536, etc.).
   - **Google Gemini Image Generation (NanoBanana)**: `gemini-2.5-flash-image` (NanoBanana) and `gemini-3-pro-image-preview` / `imagen-3` token and per-image pricing on the Gemini API.
2. **Vision-First Zero-Fluff Copywriting APIs**:
   - Token pricing for passing 4–8 product images (or a Sharp contact sheet) + raw specs into `gemini-2.5-flash`, `gpt-4.1-mini`, or `gpt-4o-mini` and generating a structured JSON `Listing Draft` (~800–1,200 output tokens).
3. **Cloud Hosting, Auth, Database & Asset Storage**:
   - **Supabase** (Free tier limits vs. $25/mo Pro tier limits for Auth MAUs, Postgres database size, Storage GBs, and Egress bandwidth when storing supplier images + generated Scene Variants).
   - **Next.js Hosting** (Vercel Hobby/Pro vs. Railway/Render/Cloudflare for running `sharp` server-side image processing and long-running AI generation requests).
4. **Total Investor Spend Summary Table**:
   - Build a clean financial table showing **Initial Setup / MVP Build Spend**, **Monthly Fixed Base Cost**, **Cost Per Product Listing** (assuming 1 Vision Copywriting run + 3–5 generated Scene Variants per product), and **Total Monthly Spend at 100, 1,000, and 10,000 products/month**.

## Answer

Full citation-backed analysis and tables: [`../research/01-investor-unit-economics-and-api-pricing.md`](../research/01-investor-unit-economics-and-api-pricing.md).

### Key Takeaways & Investor Budget Summary

1. **Upfront MVP Build & Fixed Monthly Infrastructure ($0–$45/mo):**
   - **MVP / Internal Alpha (up to 100 products):** **$0–$5/mo** fixed cost using **Supabase Free** ($0/mo: 50K MAUs, 500 MB Postgres, 1 GB Storage, 10 GB Egress) + **Vercel Hobby** ($0/mo) or **Railway Hobby** ($5/mo credit included), plus a one-time **$5** Chrome Web Store developer fee.
   - **Production Multi-Tenant Launch (100–2,500 products/mo):** **$30–$45/mo** fixed cost (**Supabase Pro** at $25/mo for 100K MAUs, 8 GB DB, 100 GB Storage, 250 GB Egress + **Railway Hobby/Pro** at $5–$20/mo or **Vercel Pro** at $20/mo). At ~5.4 MB stored per `Source Product` (supplier images + 4 `Scene Variants` + 4 `Sanitized Assets`), even **10,000 products (~54 GB)** fits well inside Supabase Pro's included 100 GB storage quota with **$0 storage overage**.

2. **Variable AI Unit Cost per Product (1 Vision Copywriting Run + 4 `Scene Variants` @ `1024×1024`):**
   - **Vision Copywriting (`Evidence Ledger` + `Listing Draft`):** **$0.0034 – $0.0052 / product** (`gemini-2.5-flash` at $0.30/1M in, $2.50/1M out; or `gpt-4.1-mini` at $0.40/1M in, $1.60/1M out).
   - **Image-to-Image `Scene Variants` (1 Ref Image In + 1 Scene Out):**
     - **Google NanoBanana (`gemini-2.5-flash-image`):** **$0.039 / image** (1,290 output tokens @ $30/1M + $0.00024 input) → **4 scenes = $0.156** → **$0.160 total AI cost / product**.
     - **OpenAI `gpt-image-1.5` (Medium):** **$0.041 / image** ($0.034 output + $0.0074 input) → **4 scenes = $0.164** → **$0.169 total AI cost / product**.
     - **OpenAI `gpt-image-1` (Medium):** **$0.051 / image** ($0.042 output + $0.0089 input) → **4 scenes = $0.204** → **$0.209 total AI cost / product**.
     - **OpenAI `gpt-image-1` (High):** **$0.176 / image** ($0.167 output + $0.0089 input) → **4 scenes = $0.704** → **$0.709 total AI cost / product**.
     - **Economy Fast Preview (`gpt-image-1-mini` Medium):** **$0.013 / image** → **4 scenes = $0.052** → **$0.056 total AI cost / product**.

3. **All-In Monthly Spend Projections (Fixed Infrastructure + Variable AI for 4 Scenes + Copy):**
   - **100 products/month:** **$16 – $26/mo** on Free/Hobby tiers (or **$46 – $66/mo** on Production Pro infra).
   - **1,000 products/month:** **$190 – $205/mo** (NanoBanana stack) or **$239 – $254/mo** (OpenAI `gpt-image-1` Medium stack).
   - **10,000 products/month:** **$1,660 – $1,675/mo** (NanoBanana stack) or **$2,152 – $2,167/mo** (OpenAI `gpt-image-1` Medium stack) — an all-in blended cost of **$0.17 – $0.22 per completed Etsy product listing**.
