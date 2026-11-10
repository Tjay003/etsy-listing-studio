// ==========================================
// STUDIO-BRIDGE.JS — Auto-Auth Discovery Bridge
// ==========================================
// Injected into the Etsy Listing Studio web app tab.
// Synchronizes active session, workspace, and shop profile to the extension.

(async function initStudioBridge() {
  console.log("[Studio-Bridge] Injected on Studio web app origin:", window.location.origin);

  async function syncSession() {
    try {
      const res = await fetch("/api/extension/session", {
        credentials: "include",
      });
      if (!res.ok) {
        console.warn("[Studio-Bridge] /api/extension/session responded with:", res.status);
        return;
      }
      const data = await res.json();
      if (data && data.authenticated) {
        console.log("[Studio-Bridge] Authenticated session discovered for:", data.user?.email);
        chrome.runtime.sendMessage({
          action: "STUDIO_AUTH_SYNC",
          session: {
            ...data,
            studioUrl: window.location.origin,
            syncedAt: Date.now(),
          },
        });
      } else {
        console.log("[Studio-Bridge] Web app has no authenticated session.");
      }
    } catch (err) {
      console.warn("[Studio-Bridge] Failed to fetch session:", err);
    }
  }

  // Mark document with extension connection status
  document.documentElement.setAttribute("data-etsy-extension-connected", "true");
  window.postMessage({ type: "ETSY_EXTENSION_PONG", version: "2.0.0" }, "*");

  // Initial sync on page load
  await syncSession();

  // Listen for explicit web app broadcast messages
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.data && event.data.type === "STUDIO_AUTH_UPDATE") {
      console.log("[Studio-Bridge] Received STUDIO_AUTH_UPDATE from web app window");
      syncSession();
    }
    if (event.data && event.data.type === "ETSY_EXTENSION_PING") {
      window.postMessage({ type: "ETSY_EXTENSION_PONG", version: "2.0.0" }, "*");
    }
  });

  // Re-sync on document visibility change (e.g. user navigated back to Studio tab)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncSession();
    }
  });
})();
