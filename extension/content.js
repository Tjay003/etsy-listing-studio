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
  const VARIATION_CLASSES = ["sku-item--image", "sku-item--skus", "sku-item--box"];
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
  ];

  const mainImages = new Set();
  const variationImagesMap = new Map();
  const descriptionImages = new Set();

  const allImgs = document.querySelectorAll("img");
  allImgs.forEach((img) => {
    const src =
      img.src ||
      img.getAttribute("data-src") ||
      img.getAttribute("lazy-src") ||
      img.getAttribute("data-lazy-src") ||
      img.getAttribute("data-src-zoom-image");
    if (!src) return;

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

    const rootNode = descContainer.shadowRoot || descContainer;
    const descImgs = rootNode.querySelectorAll("img");
    descImgs.forEach((img) => {
      const src =
        img.src ||
        img.getAttribute("data-src") ||
        img.getAttribute("lazy-src") ||
        img.getAttribute("data-lazy-src");
      if (src && (PRODUCT_HASH_REGEX.test(src) || src.includes("/kf/"))) {
        descriptionImages.add(cleanImageURL(src));
      }
    });
  }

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
async function loadDescriptionImages() {
  const originalX = window.scrollX;
  const originalY = window.scrollY;
  const scroller = document.scrollingElement || document.documentElement;
  const pageHeight = Math.max(scroller.scrollHeight || 0, document.body.scrollHeight || 0);

  const anchor = getDescriptionAnchor();
  if (anchor) {
    anchor.scrollIntoView({ block: "start", behavior: "instant" });
    window.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("scroll"));
    await waitFor(800);
  }

  const scrollTargets = [0.35, 0.55, 0.75, 0.9, 1.0].map((ratio) =>
    Math.max(0, Math.floor(pageHeight * ratio) - window.innerHeight)
  );

  let latestData = await scrapePage();
  for (const targetY of scrollTargets) {
    window.scrollTo({ left: originalX, top: targetY, behavior: "instant" });
    window.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("scroll"));
    await waitFor(600);
    latestData = await scrapePage();
  }

  window.scrollTo({ left: originalX, top: originalY, behavior: "instant" });
  await waitFor(100);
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
      .counts-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
        padding: 14px;
      }
      .count-card {
        padding: 10px;
        border: 2px solid #18181B;
        border-radius: 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        background: #FFFFFF;
      }
      .count-card.highlight {
        background: #FDE6D8;
      }
      .count-label {
        font-family: monospace;
        font-weight: 600;
        font-size: 10px;
        color: #5B5750;
      }
      .count-num {
        font-weight: 700;
        font-size: 22px;
        line-height: 1;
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

      <div class="counts-grid">
        <div class="count-card">
          <span class="count-label">MAIN</span>
          <span class="count-num" id="cnt-main">0</span>
        </div>
        <div class="count-card">
          <span class="count-label">VARIATION</span>
          <span class="count-num" id="cnt-var">0</span>
        </div>
        <div class="count-card highlight">
          <span class="count-label">DESC</span>
          <span class="count-num" id="cnt-desc">0</span>
        </div>
      </div>

      <div class="hint-text">Scroll down once to catch the rest of the description images.</div>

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

  const cntMain = shadow.getElementById("cnt-main");
  const cntVar = shadow.getElementById("cnt-var");
  const cntDesc = shadow.getElementById("cnt-desc");

  // Read synced session
  chrome.storage.local.get(["studioSession"], (res) => {
    const session = res.studioSession;
    if (session?.activeShop?.shop_name) {
      syncedShopLabel.textContent = `${session.user?.email?.split("@")[0] || "Operator"} · ${session.activeShop.shop_name}`;
    }
  });

  // Update live counts
  async function refreshCounts() {
    const data = await scrapePage();
    cntMain.textContent = data.main_images.length;
    cntVar.textContent = data.variation_images.length;
    cntDesc.textContent = data.description_images.length;
  }

  refreshCounts();
  window.addEventListener("scroll", () => {
    refreshCounts();
  }, { passive: true });

  btnSend.addEventListener("click", async () => {
    btnSend.disabled = true;
    btnSend.textContent = "⏳ Sending...";
    try {
      chrome.runtime.sendMessage({ action: "HARVEST_ACTIVE_TAB" }, (res) => {
        btnSend.disabled = false;
        btnSend.textContent = "⚡ Send to Studio";

        if (res && res.success) {
          toastMsg.innerHTML = `Saved as <span style="color: #F1641E;">${res.itemNumber}</span>`;
          pillToast.classList.add("visible");
          chrome.storage.local.get(["studioSession"], (s) => {
            const url = s.studioSession?.studioUrl || "http://localhost:3000";
            toastOpenBtn.href = `${url}/catalog`;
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
      shadow.querySelector(".counts-grid").style.display = "none";
      shadow.querySelector(".hint-text").style.display = "none";
      shadow.querySelector(".actions-row").style.display = "none";
      btnMin.textContent = "+";
    } else {
      shadow.querySelector(".counts-grid").style.display = "grid";
      shadow.querySelector(".hint-text").style.display = "block";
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
