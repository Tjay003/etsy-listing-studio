// ==========================================
// CONTENT.JS — AliExpress Scraper & In-Page 1-Click Pill
// ==========================================

console.log("[Listing Studio] Content script initialized on AliExpress page.");

function waitFor(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getParentClassChain(imgTag, depth = 12) {
  let chain = [];
  let curr = imgTag.parentElement;
  let d = 0;
  while (curr && curr.nodeName !== "#document" && d < depth) {
    if (curr.className && typeof curr.className === "string") {
      chain.push(curr.className);
    }
    curr = curr.parentElement;
    d++;
  }
  return chain.join(" ");
}

function cleanImageURL(src) {
  if (!src) return "";
  let cleanUrl = src
    .replace(/_\d+x\d+.*$/, "")
    .replace(/_Q\d+.*$/, "")
    .replace(/_50x50.*$/, "")
    .replace(/_120x120.*$/, "")
    .replace(/_220x220.*$/, "")
    .replace(/_350x350.*$/, "")
    .replace(/_640x640.*$/, "")
    .replace(/_\.webp$/, "")
    .trim();
  if (cleanUrl.startsWith("//")) {
    cleanUrl = "https:" + cleanUrl;
  }
  return cleanUrl;
}

function getDescriptionAnchor() {
  const selectors = [
    '[data-pl="product-description"]',
    "#product-description",
    "#desc-lazyload-container",
    '[class*="description--product-description--"]',
    ".product-description",
    ".detail-desc-decorate-richtext",
    '[id*="description"]',
    '[class*="description"]',
  ];
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (element) return element;
  }
  return null;
}

const getDeepTextContent = (node) => {
  if (!node) return "";
  const tagName = (node.tagName || node.nodeName || "").toUpperCase();
  if (["STYLE", "SCRIPT", "NOSCRIPT"].includes(tagName)) {
    return "";
  }

  let text = "";
  if (node.shadowRoot) {
    text += getDeepTextContent(node.shadowRoot);
  }
  if (node.childNodes && node.childNodes.length > 0) {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        text += child.textContent;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        text += " " + getDeepTextContent(child) + " ";
      }
    });
  } else {
    text += node.textContent || "";
  }
  return text;
};

function getBestImgSrc(img) {
  if (!img) return "";
  const candidates = [
    img.currentSrc,
    img.src,
    img.getAttribute("data-src"),
    img.getAttribute("lazy-src"),
    img.getAttribute("data-lazy-src"),
    img.getAttribute("data-ks-lazyload"),
    img.getAttribute("data-src-zoom-image"),
  ];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:")) {
      continue;
    }
    return trimmed;
  }
  return "";
}

function isValidDescImageSrc(src) {
  if (!src) return false;
  const lower = src.toLowerCase();
  if (
    lower.includes(".svg") ||
    lower.includes(".gif") ||
    lower.includes("avatar") ||
    lower.includes("icon") ||
    lower.includes("1x1")
  ) {
    return false;
  }
  return (
    /S[a-zA-Z0-9]{30,35}/.test(src) ||
    src.includes("/kf/") ||
    lower.includes("alicdn.com") ||
    lower.includes("aliexpress-media.com")
  );
}

function getDeepImages(root) {
  const imgs = [];
  if (!root) return imgs;

  const walk = (node) => {
    if (!node) return;
    if (node.shadowRoot) {
      walk(node.shadowRoot);
    }
    if (node.tagName === "IMG") {
      imgs.push(node);
    }
    if (node.tagName === "IFRAME") {
      try {
        if (node.contentDocument) {
          walk(node.contentDocument.body || node.contentDocument);
        }
      } catch (e) {}
    }
    const children = node.children || node.childNodes;
    if (children && children.length > 0) {
      for (let i = 0; i < children.length; i++) {
        if (children[i].nodeType === Node.ELEMENT_NODE || children[i].nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
          walk(children[i]);
        }
      }
    }
  };

  walk(root);
  return imgs;
}

function extractDescriptionUrlFromPage() {
  const normalizeUrl = (raw) => {
    if (!raw || typeof raw !== "string") return "";
    let u = raw.replace(/\\u002F/gi, "/").replace(/\\\//g, "/").trim();
    if (u.startsWith("//")) u = "https:" + u;
    return u.startsWith("http") ? u : "";
  };

  const scripts = document.querySelectorAll("script");
  for (const script of scripts) {
    const text = script.textContent || "";
    if (!text.includes("descriptionUrl")) continue;
    const match = text.match(/"descriptionUrl"\s*:\s*"([^"]+)"/);
    if (match && match[1]) {
      const normalized = normalizeUrl(match[1]);
      if (normalized) return normalized;
    }
  }

  const descIframe = document.querySelector('iframe[src*="desc"]');
  if (descIframe) {
    const normalized = normalizeUrl(descIframe.getAttribute("src") || descIframe.src);
    if (normalized) return normalized;
  }

  return "";
}

let cachedRemoteDescHref = "";
let cachedRemoteDescImages = [];

function getInterceptedDescImagesFromBg() {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(
        { action: "get_desc_images", tabUrl: window.location.href },
        (res) => {
          if (chrome.runtime.lastError) {
            resolve([]);
            return;
          }
          resolve(Array.isArray(res?.images) ? res.images : []);
        }
      );
    } catch (e) {
      resolve([]);
    }
  });
}

async function getRemoteDescriptionImages() {
  const href = window.location.href;
  if (cachedRemoteDescHref === href && cachedRemoteDescImages.length > 0) {
    return cachedRemoteDescImages;
  }

  const intercepted = await getInterceptedDescImagesFromBg();
  if (intercepted.length > 0) {
    cachedRemoteDescHref = href;
    cachedRemoteDescImages = intercepted;
    return intercepted;
  }

  const descUrl = extractDescriptionUrlFromPage();
  if (!descUrl) return [];

  const fetched = await new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(
        { action: "FETCH_DESC_URL", url: descUrl, tabUrl: href },
        (res) => {
          if (chrome.runtime.lastError) {
            resolve([]);
            return;
          }
          resolve(Array.isArray(res?.images) ? res.images : []);
        }
      );
    } catch (e) {
      resolve([]);
    }
  });

  if (fetched.length > 0) {
    cachedRemoteDescHref = href;
    cachedRemoteDescImages = fetched;
  }
  return fetched;
}

// ------------------------------------------
// SCRAPE DOM
// ------------------------------------------
async function scrapePage() {
  let title = "";
  const titleSelectors = [
    ".title--productTitleText--3v5S1kE",
    "[data-pl='product-title']",
    ".product-title",
    "h1",
  ];
  for (const sel of titleSelectors) {
    const el = document.querySelector(sel);
    if (el) {
      title = el.innerText.trim();
      if (title) break;
    }
  }
  if (!title) {
    title = document.title.replace("- AliExpress", "").trim();
  }

  let price = "";
  const priceSelectors = [
    '[class*="price-default--current--"]',
    '[class*="price-default--currentWrap--"]',
    '[class*="price--currentPriceText--"]',
    ".price--currentPriceText--2s1756t",
    ".price--currentPriceText--32sS1kE",
    "[data-pl='product-price']",
    ".product-price-current",
    ".price-promotion",
  ];
  for (const sel of priceSelectors) {
    const el = document.querySelector(sel);
    if (el) {
      price = el.innerText.trim();
      if (price) break;
    }
  }

  const PRODUCT_HASH_REGEX = /S[a-zA-Z0-9]{30,35}/;
  const MAIN_CLASSES = ["image-view-v2--wrap", "slider--img", "magnifier--wrap"];
  const VARIATION_CLASSES = [
    "sku-item--image",
    "sku-item--skus",
    "sku-item--box",
    "sku-item--property",
    "sku-property-image",
    "sku-property-item",
    "sku-item--wrap",
  ];
  const DESCRIPTION_CLASSES = [
    "detail-desc-decorate-richtext",
    "product-description",
    "description--product-description",
  ];
  const SKIP_CLASSES = [
    "card-out-wrapper",
    "slider-card",
    "Categoey--",
    "shipping--",
    "choice-mind--",
    "coupon-block--",
    "price-default--",
    "recently-view",
    "recentlyview",
    "pc-header",
    "footer",
    "video--icon",
    "play-icon",
    "play-btn",
    "slider--play",
  ];

  const mainImages = new Set();
  const variationImagesMap = new Map();
  const descriptionImages = new Set();

  const allImgs = document.querySelectorAll("img");
  allImgs.forEach((img) => {
    const src = getBestImgSrc(img);
    if (!src) return;
    if (/\/\d{1,2}x\d{1,2}\.(png|webp|avif|gif|svg)/i.test(src)) return;

    if (
      !PRODUCT_HASH_REGEX.test(src) &&
      !src.includes("/kf/") &&
      !src.includes("alicdn.com") &&
      !src.includes("aliexpress-media.com")
    ) {
      return;
    }

    const chain = getParentClassChain(img);
    if (SKIP_CLASSES.some((skipCls) => chain.includes(skipCls))) return;

    let parent = img.parentElement;
    let isReviewOrAvatar = false;
    while (parent) {
      const id = (parent.id || "").toLowerCase();
      const className = (typeof parent.className === "string" ? parent.className : "").toLowerCase();
      if (
        id.includes("feedback") ||
        id.includes("review") ||
        id.includes("comment") ||
        id.includes("avatar") ||
        className.includes("feedback") ||
        className.includes("review") ||
        className.includes("comment") ||
        className.includes("avatar") ||
        className.includes("user-")
      ) {
        isReviewOrAvatar = true;
        break;
      }
      parent = parent.parentElement;
    }
    if (isReviewOrAvatar) return;

    const cleanUrl = cleanImageURL(src);
    if (VARIATION_CLASSES.some((c) => chain.includes(c))) {
      variationImagesMap.set(cleanUrl, {
        url: cleanUrl,
        name: (img.alt || img.title || "").trim(),
      });
    } else if (MAIN_CLASSES.some((c) => chain.includes(c))) {
      mainImages.add(cleanUrl);
    } else if (DESCRIPTION_CLASSES.some((c) => chain.includes(c))) {
      descriptionImages.add(cleanUrl);
    }
  });

  // Specs
  const specsObj = {};
  const propContainers = document.querySelectorAll(
    '[class*="specification--prop--"], .product-prop'
  );
  propContainers.forEach((container) => {
    const titleEl = container.querySelector(
      '[class*="specification--title--"], .title, .name'
    );
    const descEl = container.querySelector(
      '[class*="specification--desc--"], .value, .desc'
    );
    if (titleEl && descEl) {
      const key = titleEl.textContent.replace(/:$/, "").trim();
      const val = descEl.textContent.trim();
      if (key && val) specsObj[key] = val;
    }
  });

  // Description text
  const descContainer = document.querySelector(
    '[class*="description--product-description--"], [data-pl="product-description"], #product-description, .product-description, #desc-lazyload-container, .detail-desc-decorate-richtext'
  );
  let descText = "";
  if (descContainer) {
    const rawDesc = getDeepTextContent(descContainer);
    descText = rawDesc
      .replace(/window\.adminAccountId\s*=\s*\d+;/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    const descImgs = getDeepImages(descContainer);
    descImgs.forEach((img) => {
      const src = getBestImgSrc(img);
      if (isValidDescImageSrc(src)) {
        descriptionImages.add(cleanImageURL(src));
      }
    });
  }

  const remoteDescImages = await getRemoteDescriptionImages();
  remoteDescImages.forEach((imgUrl) => {
    const cleaned = cleanImageURL(imgUrl);
    if (cleaned && !mainImages.has(cleaned) && !variationImagesMap.has(cleaned)) {
      descriptionImages.add(cleaned);
    }
  });

  return {
    title,
    price,
    main_images: Array.from(mainImages),
    variation_images: Array.from(variationImagesMap.values()),
    description_images: Array.from(descriptionImages),
    specs: specsObj,
    description_text: descText,
  };
}

// ------------------------------------------
// PROGRAMMATIC SCROLL FOR DESCRIPTION IMAGES
// ------------------------------------------
async function hasDescriptionImages(scrapedData) {
  if (scrapedData?.description_images?.length > 0) {
    return true;
  }
  const remote = await getRemoteDescriptionImages();
  return remote.length > 0;
}

async function expandDescriptionIfCollapsed() {
  const buttons = document.querySelectorAll('[class*="extend--"] button, [class*="description--"] button');
  for (const btn of buttons) {
    const text = (btn.innerText || btn.textContent || "").trim();
    if (/view more|show more|see more/i.test(text)) {
      btn.click();
      await waitFor(600);
      return true;
    }
  }
  return false;
}

async function loadDescriptionImages() {
  let latestData = await scrapePage();
  let found = await hasDescriptionImages(latestData);
  if (found) {
    return latestData;
  }

  const expanded = await expandDescriptionIfCollapsed();
  if (expanded) {
    latestData = await scrapePage();
    found = await hasDescriptionImages(latestData);
    if (found) {
      return latestData;
    }
  }

  const originalX = window.scrollX;
  const originalY = window.scrollY;
  let didScroll = false;

  const anchor = getDescriptionAnchor();
  if (anchor) {
    anchor.scrollIntoView({ block: "start", behavior: "instant" });
    didScroll = true;
    window.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("scroll"));
    await waitFor(800);
    latestData = await scrapePage();
    found = await hasDescriptionImages(latestData);
  }

  if (!found) {
    const scroller = document.scrollingElement || document.documentElement;
    const pageHeight = Math.max(scroller.scrollHeight || 0, document.body.scrollHeight || 0);
    const scrollTargets = [0.35, 0.55, 0.75, 0.9, 1.0].map((ratio) =>
      Math.max(0, Math.floor(pageHeight * ratio) - window.innerHeight)
    );

    for (const targetY of scrollTargets) {
      window.scrollTo({ left: originalX, top: targetY, behavior: "instant" });
      didScroll = true;
      window.dispatchEvent(new Event("scroll"));
      document.dispatchEvent(new Event("scroll"));
      await waitFor(600);

      latestData = await scrapePage();
      if (await hasDescriptionImages(latestData)) {
        break;
      }
    }
  }

  if (didScroll) {
    window.scrollTo({ left: originalX, top: originalY, behavior: "instant" });
    await waitFor(100);
  }
  return latestData;
}

// ------------------------------------------
// UNIFIED HARVEST PIPELINE
// ------------------------------------------
async function harvestFullProduct() {
  await loadDescriptionImages();
  const data = await scrapePage();
  return data;
}

// ------------------------------------------
// MESSAGE LISTENERS
// ------------------------------------------
if (!window.__ETSY_STUDIO_SCRAPER_LISTENER__) {
  window.__ETSY_STUDIO_SCRAPER_LISTENER__ = true;

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "harvestFullProduct") {
      harvestFullProduct()
        .then((data) => sendResponse({ success: true, data }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }

    if (request.action === "scrapeProduct") {
      scrapePage()
        .then((data) => sendResponse({ success: true, data }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }

    if (request.action === "getPreviewCounts") {
      scrapePage()
        .then((data) => {
          sendResponse({
            success: true,
            counts: {
              main: data.main_images.length,
              variation: data.variation_images.length,
              description: data.description_images.length,
            },
          });
        })
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }

    if (request.action === "loadDescriptionImages") {
      loadDescriptionImages()
        .then((data) => sendResponse({ success: true, data }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }
  });
}

// ------------------------------------------
// IN-PAGE 1-CLICK FLOATING PILL (SHADOW DOM)
// ------------------------------------------
function mountInPageFloatingPill() {
  if (document.getElementById("etsy-studio-pill-host")) return;

  const host = document.createElement("div");
  host.id = "etsy-studio-pill-host";
  host.style.position = "fixed";
  host.style.bottom = "28px";
  host.style.right = "28px";
  host.style.zIndex = "2147483647";
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      }
      .pill-container {
        width: 340px;
        background: #FFFFFF;
        color: #18181B;
        border: 2px solid #18181B;
        border-radius: 16px;
        box-shadow: 5px 5px 0 #18181B;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .pill-header {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 12px 14px;
        background: #F7F3EC;
        border-bottom: 2px solid #18181B;
      }
      .logo-box {
        width: 26px;
        height: 26px;
        background: #F1641E;
        border: 1.5px solid #18181B;
        border-radius: 7px;
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 900;
        font-size: 14px;
        color: #18181B;
      }
      .title-col {
        display: flex;
        flex-direction: column;
        gap: 3px;
        flex: 1;
      }
      .title-name {
        font-weight: 700;
        font-size: 14px;
        line-height: 1;
      }
      .status-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-weight: 600;
        font-size: 11px;
        color: #46423C;
      }
      .status-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #22A05A;
      }
      .btn-minimize {
        width: 28px;
        height: 28px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: transparent;
        color: #18181B;
        border: 1.5px solid #18181B;
        border-radius: 8px;
        cursor: pointer;
        font-weight: bold;
      }
      .counts-summary {
        padding: 12px 14px;
        font-family: monospace;
        font-size: 13px;
        font-weight: 700;
        color: #18181B;
      }
      .hint-text {
        padding: 0 14px 12px;
        font-size: 12px;
        color: #46423C;
        line-height: 1.4;
      }
      .actions-row {
        display: flex;
        gap: 8px;
        padding: 0 14px 14px;
      }
      .btn-send {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        height: 48px;
        background: #F1641E;
        color: #18181B;
        border: 2px solid #18181B;
        border-radius: 10px;
        box-shadow: 3px 3px 0 #18181B;
        font-weight: 700;
        font-size: 15px;
        cursor: pointer;
        transition: transform 0.05s ease;
      }
      .btn-send:hover {
        background: #FF7A3D;
      }
      .btn-send:active {
        transform: translate(2px, 2px);
        box-shadow: 1px 1px 0 #18181B;
      }
      .btn-send:disabled {
        opacity: 0.7;
        cursor: not-allowed;
      }
      .btn-add-queue {
        width: 48px;
        height: 48px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #FFFFFF;
        color: #18181B;
        border: 2px solid #18181B;
        border-radius: 10px;
        cursor: pointer;
        font-size: 16px;
      }
      .toast {
        display: none;
        align-items: center;
        gap: 10px;
        padding: 12px 14px;
        background: #18181B;
        color: #F7F3EC;
        border: 2px solid #18181B;
        border-radius: 12px;
        box-shadow: 4px 4px 0 #F1641E;
        margin-bottom: 12px;
      }
      .toast.visible {
        display: flex;
      }
      .toast-badge {
        width: 24px;
        height: 24px;
        border-radius: 999px;
        background: #22A05A;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #FFFFFF;
        font-weight: bold;
        font-size: 12px;
      }
      .toast-text {
        flex: 1;
        font-weight: 600;
        font-size: 13px;
      }
      .toast-link {
        font-weight: 700;
        font-size: 12px;
        color: #F7F3EC;
        text-decoration: underline;
        cursor: pointer;
      }
    </style>

    <div class="toast" id="pill-toast">
      <span class="toast-badge">✓</span>
      <span class="toast-text" id="toast-msg">Saved as #043</span>
      <a class="toast-link" id="toast-open-btn" target="_blank">Open</a>
    </div>

    <div class="pill-container" id="pill-card">
      <div class="pill-header">
        <div class="logo-box">S</div>
        <div class="title-col">
          <span class="title-name">Listing Studio</span>
          <span class="status-pill">
            <span class="status-dot"></span>
            <span id="synced-shop-label">Synced Shop</span>
          </span>
        </div>
        <button class="btn-minimize" id="btn-minimize" title="Minimize">−</button>
      </div>

      <div class="counts-summary" id="counts-summary">0 photos (0M · 0V · 0D)</div>

      <div class="hint-text" id="pill-hint-text">Scroll down once to catch the rest of the description images.</div>

      <div class="actions-row">
        <button class="btn-send" id="btn-send-studio">⚡ Send to Studio</button>
        <button class="btn-add-queue" id="btn-add-bulk" title="Add to bulk queue">+</button>
      </div>
    </div>
  `;

  const btnSend = shadow.getElementById("btn-send-studio");
  const btnAddBulk = shadow.getElementById("btn-add-bulk");
  const btnMin = shadow.getElementById("btn-minimize");
  const pillCard = shadow.getElementById("pill-card");
  const pillToast = shadow.getElementById("pill-toast");
  const toastMsg = shadow.getElementById("toast-msg");
  const toastOpenBtn = shadow.getElementById("toast-open-btn");
  const syncedShopLabel = shadow.getElementById("synced-shop-label");

  const countsSummary = shadow.getElementById("counts-summary");
  const hintText = shadow.getElementById("pill-hint-text");
  let lastDescCount = 0;

  // Read synced session
  chrome.storage.local.get(["studioSession"], (res) => {
    const session = res.studioSession;
    if (session?.activeShop?.shop_name) {
      syncedShopLabel.textContent = `${session.user?.email?.split("@")[0] || "Operator"} · ${session.activeShop.shop_name}`;
    }
  });

  // Update live counts (coalesced so concurrent hydration/scroll events don't overlap)
  let isRefreshingCounts = false;
  let refreshPending = false;
  async function refreshCounts() {
    if (isRefreshingCounts) {
      refreshPending = true;
      return;
    }
    isRefreshingCounts = true;
    try {
      const data = await scrapePage();
      const m = data.main_images.length;
      const v = data.variation_images.length;
      const d = data.description_images.length;
      lastDescCount = d;
      countsSummary.textContent = `${m + v + d} photos (${m}M · ${v}V · ${d}D)`;
      if (!minimized) {
        hintText.style.display = d > 0 ? "none" : "block";
      }
    } finally {
      isRefreshingCounts = false;
      if (refreshPending) {
        refreshPending = false;
        refreshCounts();
      }
    }
  }

  let refreshTimer = null;
  function scheduleRefreshCounts(delayMs = 300) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshCounts();
    }, delayMs);
  }

  refreshCounts();
  setTimeout(() => refreshCounts(), 800);
  setTimeout(() => refreshCounts(), 2000);
  setTimeout(() => refreshCounts(), 4000);

  if (document.body) {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (host.contains(mutation.target)) continue;
        if (mutation.type === "attributes") {
          scheduleRefreshCounts(350);
          return;
        }
        if (mutation.addedNodes && mutation.addedNodes.length > 0) {
          scheduleRefreshCounts(350);
          return;
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "data-src", "class"],
    });
  }

  window.addEventListener("scroll", () => {
    scheduleRefreshCounts(250);
  }, { passive: true });

  btnSend.addEventListener("click", async () => {
    btnSend.disabled = true;
    btnSend.textContent = "⏳ Sending...";
    try {
      chrome.runtime.sendMessage({ action: "HARVEST_ACTIVE_TAB" }, (res) => {
        btnSend.disabled = false;
        btnSend.textContent = "⚡ Send to Studio";

        if (res && res.success) {
          toastMsg.innerHTML = res.wasRestored
            ? `Restored <span style="color: #F1641E;">${res.itemNumber}</span> from Trash`
            : `Saved as <span style="color: #F1641E;">${res.itemNumber}</span>`;
          pillToast.classList.add("visible");
          chrome.storage.local.get(["studioSession"], (s) => {
            const url = s.studioSession?.studioUrl || "http://localhost:3000";
            toastOpenBtn.href = res.product?.id ? `${url}/studio/${res.product.id}` : `${url}/catalog`;
          });
          setTimeout(() => {
            pillToast.classList.remove("visible");
          }, 6000);
        } else {
          alert(`Could not send to Listing Studio: ${res?.error || "Unknown error"}`);
        }
      });
    } catch (err) {
      btnSend.disabled = false;
      btnSend.textContent = "⚡ Send to Studio";
      alert("Error sending to Listing Studio: " + err.message);
    }
  });

  btnAddBulk.addEventListener("click", () => {
    chrome.runtime.sendMessage(
      { action: "ENQUEUE_BULK_URLS", urls: [window.location.href], autoStart: true },
      (res) => {
        if (res && res.success) {
          toastMsg.textContent = "Added to bulk harvest queue";
          pillToast.classList.add("visible");
          setTimeout(() => pillToast.classList.remove("visible"), 4000);
        }
      }
    );
  });

  let minimized = false;
  btnMin.addEventListener("click", () => {
    minimized = !minimized;
    if (minimized) {
      countsSummary.style.display = "none";
      hintText.style.display = "none";
      shadow.querySelector(".actions-row").style.display = "none";
      btnMin.textContent = "+";
    } else {
      countsSummary.style.display = "block";
      hintText.style.display = lastDescCount > 0 ? "none" : "block";
      shadow.querySelector(".actions-row").style.display = "flex";
      btnMin.textContent = "−";
    }
  });
}

// Mount pill when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountInPageFloatingPill);
} else {
  mountInPageFloatingPill();
}
