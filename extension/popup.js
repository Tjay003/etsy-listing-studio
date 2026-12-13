// ==========================================
// POPUP.JS — Extension Popup Orchestrator
// ==========================================

document.addEventListener("DOMContentLoaded", async () => {
  // Elements
  const userInitials = document.getElementById("user-initials");
  const workspaceName = document.getElementById("workspace-name");
  const accountHint = document.getElementById("account-hint");
  const shopSelect = document.getElementById("shop-select");

  const tabBtnThis = document.getElementById("tab-btn-this");
  const tabBtnBulk = document.getElementById("tab-btn-bulk");
  const panelThis = document.getElementById("panel-this");
  const panelBulk = document.getElementById("panel-bulk");
  const queueCountBadge = document.getElementById("queue-count-badge");

  const tabTitle = document.getElementById("tab-title");
  const tabUrl = document.getElementById("tab-url");
  const thisMainCnt = document.getElementById("this-main-cnt");
  const thisVarCnt = document.getElementById("this-var-cnt");
  const thisDescCnt = document.getElementById("this-desc-cnt");
  const btnSendActive = document.getElementById("btn-send-active");
  const btnOpenSidepanel = document.getElementById("btn-open-sidepanel");
  const btnOpenSidepanelAlt = document.getElementById("btn-open-sidepanel-alt");
  const nextItemTarget = document.getElementById("next-item-target");

  async function openUniversalClipper() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.windowId) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        window.close();
      }
    } catch (err) {
      console.warn("Failed to open side panel:", err);
    }
  }

  if (btnOpenSidepanel) {
    btnOpenSidepanel.addEventListener("click", openUniversalClipper);
  }
  if (btnOpenSidepanelAlt) {
    btnOpenSidepanelAlt.addEventListener("click", openUniversalClipper);
  }

  const bulkPasteInput = document.getElementById("bulk-paste-input");
  const btnAddBulkPaste = document.getElementById("btn-add-bulk-paste");

  const queueCompletedStat = document.getElementById("queue-completed-stat");
  const queueTotalStat = document.getElementById("queue-total-stat");
  const queueTimeEst = document.getElementById("queue-time-est");
  const queueProgressBar = document.getElementById("queue-progress-bar");
  const btnQueueToggle = document.getElementById("btn-queue-toggle");
  const btnQueueRetry = document.getElementById("btn-queue-retry");
  const btnQueueClear = document.getElementById("btn-queue-clear");
  const queueListContainer = document.getElementById("queue-list-container");
  const emptyQueueMsg = document.getElementById("empty-queue-msg");

  const linkOpenStudio = document.getElementById("link-open-studio");

  // 1. Tab Navigation
  tabBtnThis.addEventListener("click", () => {
    tabBtnThis.classList.add("active");
    tabBtnBulk.classList.remove("active");
    panelThis.classList.add("active");
    panelBulk.classList.remove("active");
  });

  tabBtnBulk.addEventListener("click", () => {
    tabBtnBulk.classList.add("active");
    tabBtnThis.classList.remove("active");
    panelBulk.classList.add("active");
    panelThis.classList.remove("active");
  });

  // 2. Load Synced Studio Session
  let currentSession = null;
  async function loadSession() {
    const data = await chrome.storage.local.get(["studioSession"]);
    currentSession = data.studioSession;

    if (currentSession && currentSession.accessToken && currentSession.workspace) {
      const ws = currentSession.workspace;
      workspaceName.textContent = ws.name || "My Workspace";
      accountHint.textContent = `Signed in as ${currentSession.user?.email || "Operator"}`;

      const nameWords = (ws.name || "Workspace").split(" ");
      userInitials.textContent = nameWords.map((w) => w[0]).join("").slice(0, 2).toUpperCase();

      // Populate Shop Profiles
      shopSelect.innerHTML = "";
      (currentSession.shopProfiles || []).forEach((shop) => {
        const opt = document.createElement("option");
        opt.value = shop.id;
        opt.textContent = shop.shop_name;
        if (shop.id === currentSession.activeShop?.id) {
          opt.selected = true;
        }
        shopSelect.appendChild(opt);
      });

      const nextNum = currentSession.activeShop?.next_item_number || 1;
      nextItemTarget.textContent = `#${String(nextNum).padStart(3, "0")}`;

      if (currentSession.studioUrl) {
        linkOpenStudio.href = `${currentSession.studioUrl}/catalog`;
      }
    } else {
      workspaceName.textContent = "Listing Studio";
      accountHint.textContent = "Open Studio tab to sync session";
    }
  }

  await loadSession();

  // Handle Shop profile switch from extension
  shopSelect.addEventListener("change", async () => {
    if (!currentSession) return;
    const chosenShopId = shopSelect.value;
    const chosenShop = (currentSession.shopProfiles || []).find((s) => s.id === chosenShopId);
    if (chosenShop) {
      currentSession.activeShop = chosenShop;
      await chrome.storage.local.set({ studioSession: currentSession });
      nextItemTarget.textContent = `#${String(chosenShop.next_item_number || 1).padStart(3, "0")}`;
    }
  });

  // 3. Inspect Active Tab
  async function inspectActiveTab() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const activeTab = tabs[0];
      if (!activeTab || !activeTab.url) {
        tabTitle.textContent = "No active tab";
        btnSendActive.disabled = true;
        return;
      }

      const isAli =
        activeTab.url.includes("aliexpress.com/item") ||
        activeTab.url.includes("aliexpress.us/item");

      if (!isAli) {
        tabTitle.textContent = "Non-AliExpress site";
        tabUrl.textContent = "Use Universal Clipper (Side Panel) for any site";
        btnSendActive.disabled = true;
        if (btnOpenSidepanelAlt) btnOpenSidepanelAlt.style.display = "block";
        return;
      }
      if (btnOpenSidepanelAlt) btnOpenSidepanelAlt.style.display = "none";

      tabTitle.textContent = "Supplier product detected";
      tabUrl.textContent = activeTab.url.replace(/^https?:\/\//, "").split("?")[0];
      btnSendActive.disabled = false;

      // Request counts from tab
      chrome.tabs.sendMessage(activeTab.id, { action: "getPreviewCounts" }, (res) => {
        if (!chrome.runtime.lastError && res && res.counts) {
          thisMainCnt.textContent = res.counts.main;
          thisVarCnt.textContent = res.counts.variation;
          thisDescCnt.textContent = res.counts.description;
        }
      });
    } catch (err) {
      console.warn("inspectActiveTab error:", err);
    }
  }

  await inspectActiveTab();

  // 4. Send Active Tab to Studio
  btnSendActive.addEventListener("click", () => {
    btnSendActive.disabled = true;
    btnSendActive.textContent = "⏳ Scraping & Sending...";

    chrome.runtime.sendMessage({ action: "HARVEST_ACTIVE_TAB" }, async (res) => {
      btnSendActive.disabled = false;
      if (res && res.success) {
        btnSendActive.textContent = res.wasRestored
          ? `✓ Restored ${res.itemNumber}!`
          : `✓ Saved as ${res.itemNumber}!`;
        // Advance next item target in UI
        if (currentSession?.activeShop) {
          currentSession.activeShop.next_item_number =
            (currentSession.activeShop.next_item_number || 1) + 1;
          await chrome.storage.local.set({ studioSession: currentSession });
          nextItemTarget.textContent = `#${String(
            currentSession.activeShop.next_item_number
          ).padStart(3, "0")}`;
        }
        setTimeout(() => {
          btnSendActive.textContent = `⚡ Send to Studio as ${nextItemTarget.textContent}`;
        }, 3000);
      } else {
        btnSendActive.textContent = "⚡ Send to Studio";
        alert("Failed to ingest product: " + (res?.error || "Unknown error"));
      }
    });
  });

  // 5. Add to Bulk Queue
  btnAddBulkPaste.addEventListener("click", () => {
    const raw = bulkPasteInput.value.trim();
    if (!raw) return;

    const urls = raw
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter((u) => u.length > 0 && u.includes("aliexpress"));

    if (urls.length === 0) {
      alert("No valid AliExpress URLs found. Paste links matching aliexpress.com/item/...");
      return;
    }

    chrome.runtime.sendMessage(
      { action: "ENQUEUE_BULK_URLS", urls, autoStart: true },
      (res) => {
        if (res && res.success) {
          bulkPasteInput.value = "";
          // Switch to Bulk queue tab
          tabBtnBulk.click();
          renderQueue();
        } else {
          alert("Error enqueuing URLs: " + (res?.error || "Unknown"));
        }
      }
    );
  });

  // 6. Render Bulk Queue State
  async function renderQueue() {
    const res = await chrome.storage.local.get(["bulkHarvestQueue"]);
    const queue = res.bulkHarvestQueue || { status: "idle", items: [] };

    const total = queue.items.length;
    const completed = queue.items.filter((i) => i.status === "completed").length;
    const running = queue.items.find((i) => i.status === "scraping" || i.status === "opening_tab" || i.status === "uploading");
    const failed = queue.items.filter((i) => i.status === "failed").length;

    queueCountBadge.textContent = total;
    queueCompletedStat.textContent = completed;
    queueTotalStat.textContent = total;

    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    queueProgressBar.style.width = `${pct}%`;

    if (queue.status === "running") {
      btnQueueToggle.textContent = "Pause";
      const remaining = total - completed;
      queueTimeEst.textContent = `~${Math.ceil((remaining * 15) / 60)} min left`;
    } else if (queue.status === "paused") {
      btnQueueToggle.textContent = "Resume";
      queueTimeEst.textContent = "Queue paused";
    } else if (total > 0 && completed === total) {
      btnQueueToggle.textContent = "Finished";
      queueTimeEst.textContent = "All done";
    } else {
      btnQueueToggle.textContent = "Start";
      queueTimeEst.textContent = "Queue idle";
    }

    if (failed > 0) {
      btnQueueRetry.style.display = "block";
      btnQueueRetry.textContent = `Retry ${failed} failed`;
    } else {
      btnQueueRetry.style.display = "none";
    }

    // Render list rows
    if (total === 0) {
      emptyQueueMsg.style.display = "block";
      queueListContainer.innerHTML = "";
      queueListContainer.appendChild(emptyQueueMsg);
      return;
    }

    emptyQueueMsg.style.display = "none";
    queueListContainer.innerHTML = "";

    queue.items.forEach((item) => {
      const row = document.createElement("div");
      row.className = `queue-item-row ${item.status === "scraping" ? "running" : ""}`;

      let dotClass = "waiting";
      let dotText = "";
      let note = "Waiting";

      if (item.status === "completed") {
        dotClass = "done";
        dotText = "✓";
        note = `Sent as ${item.itemNumber || "item"} · M ${item.counts?.main || 0} · V ${item.counts?.variation || 0} · D ${item.counts?.description || 0}`;
      } else if (item.status === "scraping" || item.status === "opening_tab" || item.status === "uploading") {
        dotClass = "running";
        dotText = "…";
        note = "Scrolling for description images in background tab...";
      } else if (item.status === "failed") {
        dotClass = "failed";
        dotText = "!";
        note = item.error || "Failed during scrape";
      }

      row.innerHTML = `
        <span class="queue-dot ${dotClass}">${dotText}</span>
        <div class="queue-item-info">
          <span class="queue-item-url">${item.cleanUrl || item.rawUrl}</span>
          <span class="queue-item-note">${note}</span>
        </div>
        ${item.itemNumber ? `<span class="queue-item-tag" style="color: var(--accent-text);">${item.itemNumber}</span>` : ""}
      `;

      queueListContainer.appendChild(row);
    });
  }

  // Queue controls
  btnQueueToggle.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "GET_QUEUE_STATE" }, (res) => {
      const q = res?.queue;
      if (q?.status === "running") {
        chrome.runtime.sendMessage({ action: "PAUSE_QUEUE" }, renderQueue);
      } else {
        chrome.runtime.sendMessage({ action: "RESUME_QUEUE" }, renderQueue);
      }
    });
  });

  btnQueueRetry.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "RETRY_FAILED_QUEUE" }, renderQueue);
  });

  btnQueueClear.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "CLEAR_QUEUE" }, renderQueue);
  });

  // Initial queue render and auto-refresh on storage change
  await renderQueue();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local") {
      if (changes.bulkHarvestQueue) {
        renderQueue();
      }
      if (changes.studioSession) {
        loadSession();
      }
    }
  });
});
