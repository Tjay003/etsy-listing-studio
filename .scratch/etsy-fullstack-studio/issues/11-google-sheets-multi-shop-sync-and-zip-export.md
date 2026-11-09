# 11: 13-Column Google Sheets Multi-Shop Sync & Sanitized Listing Pack ZIP Export

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** The final review, approval, and export workflow allowing an Operator to set a **`Quotation Price`**, mark a **`Source Product`** and its **`Listing Draft`** / **`Scene Variants`** as approved, sync single or batch products with 1 click to the **13-Column Google Sheet** (automatically routed to the active **`Shop Profile`** tab with native checkboxes, status dropdowns, in-place deduplication, and numerical `#ItemNumber` ordering), copy the embedded Google Apps Script v3 template from an in-app setup modal, and download a ready-to-upload **`.zip` Listing Pack** containing all approved **`Sanitized Assets`** (`0 EXIF / 0 C2PA`) plus formatted `listing.txt` / `listing.json` copy.

**Blocked by:** [09: Vision-First Zero-Fluff Copywriter & Dual-Mode Copywriting Engine Adapter (`cli_queue` + `direct_api`)](./09-vision-first-copywriter-and-dual-mode-adapter.md), [10: Image2Image Scene Studio (`gpt-image-1.5` High-Fidelity, NanoBanana & `Strict Product Lock`)](./10-image2image-scene-studio-and-provider-adapter.md)

**Status:** ready-for-agent

- [ ] An Operator can enter a `Quotation Price`, approve a `Listing Draft`, and toggle `edited_photos_ready` (or have it auto-checked when at least one `Scene Variant` is approved).
- [ ] Clicking **Sync to Google Sheets** (single product or batch) posts the 13-column payload (`ID`, `Title`, `Link`, `Edited Photo Ready?`, `Status`, `Category`, `Etsy Title`, `Description`, `Tags`, `Aliexpress Price`, `Quotation Price`, `Folder/Slug Name`, `Last Synced`) to the active `Shop Profile`'s webhook URL, routing to the shop's tab and maintaining numerical `#ItemNumber` order.
- [ ] The **Sheets & Export** view includes a 1-click copy modal with the Google Apps Script v3 code (`google-apps-script-template.ts`) and webhook connection tester.
- [ ] Clicking **Download Listing Pack (.zip)** streams a ZIP archive containing all approved `Sanitized Assets` (re-verified `0 EXIF / 0 C2PA`) alongside `listing.txt` and `listing.json`.
