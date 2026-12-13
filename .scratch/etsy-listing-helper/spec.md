# Spec: Chrome Extension — Etsy Listing Helper

## Goal
Make manual listing creation on Etsy Seller Manager (`etsy.com/your/shops/me/listing-editor/...`) fast and low-friction without using Etsy's API or automated publishing. The user remains 100% in manual control and clicks Publish on Etsy themselves.

## Non-Goals
- No Etsy OAuth / API listing creation or automated publishing.
- No automatic clicking of Etsy's **Publish** or **Save as draft** buttons.
- No background scraping of Etsy seller metrics.

## User Flow
1. User opens Etsy's **Add a listing** page and opens the existing Chrome Extension Side Panel (`extension/sidepanel.html`).
2. User switches the Side Panel header tab from **Clipper** to **Etsy Helper**.
3. The panel loads approved/ready listings for the active workspace (filterable by `#itemNumber`, title, and `Ready` vs `Published`).
4. User selects a listing (e.g., `#030`), seeing:
   - **Title** (`Copy` + `Fill` button)
   - **Category** (`Copy` button)
   - **Description** (`Copy` + `Fill` button)
   - **13 SEO Tags** (`Copy comma-separated` + `Fill all tags` button)
   - **Price** (`quotation_price`, `Copy` + `Fill` button)
   - **Clean Scene Gallery** (thumbnails of scrubbed `scene_variants` — drag-ready or 1-click download ZIP/all)
   - **Mark Published** button (updates `source_products.status = "published"` in Studio so the user never double-lists an item).
5. Clicking **Fill** sends a message to a content script on the active `etsy.com` tab to populate the matching Etsy form field via React-compatible native value setter + `input`/`change` events. If Etsy's DOM changes or a selector isn't found, it gracefully falls back to copying the value to clipboard and shows a clear notice.

## Architecture & Data Contract
- **Backend API**: `GET /api/workspaces/[workspaceId]/etsy-helper/listings` (authenticated via existing extension bearer/cookie auth) returning approved/ready listings with latest draft (`title`, `category`, `description`, `tags`), `quotation_price`, `status`, and scrubbed `scene_variants` (`id`, `public_url`, `preset_key`).
- **Mark Published**: Reuses existing `PATCH /api/workspaces/[workspaceId]/products/[productId]` (`{ status: "published" }`).
- **Extension UI**: `extension/sidepanel.html`, `extension/sidepanel.css`, `extension/sidepanel.js` — adds a 2-tab switcher (`Clipper` | `Etsy Helper`) preserving Minimalist Neobrutalism styling.
- **Content Script**: `extension/etsy-helper-content.js` injected on `*://*.etsy.com/*` (or programmatic `chrome.scripting.executeScript` on active tab) to fill Title, Description, Price, and Tags cleanly without touching Publish.
