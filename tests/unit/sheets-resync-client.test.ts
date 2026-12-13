import { describe, it, expect, vi, afterEach } from "vitest";
import { resyncSheetRow, sheetResyncToast } from "@/lib/sheets-resync-client";

describe("resyncSheetRow", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("POSTs the product id to the Sheets route and reports success", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, count: 1 }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await resyncSheetRow("ws-1", "prod-1");

    expect(res).toEqual({ ok: true, message: "Sheet row updated" });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/workspaces/ws-1/export/sheets",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ productId: "prod-1" }) })
    );
  });

  it("returns the server's error message from a JSON error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Google Sheets webhook URL is not configured" }), { status: 422 })
      )
    );

    const res = await resyncSheetRow("ws-1", "prod-1");

    expect(res.ok).toBe(false);
    expect(res.message).toBe("Google Sheets webhook URL is not configured");
  });

  it("handles a non-JSON 502", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("<html>Bad Gateway</html>", { status: 502 }))
    );

    const res = await resyncSheetRow("ws-1", "prod-1");

    expect(res.ok).toBe(false);
    expect(res.message).toContain("502");
  });

  it("handles a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const res = await resyncSheetRow("ws-1", "prod-1");

    expect(res).toEqual({ ok: false, message: "Failed to fetch" });
  });

  it("does not double the full stop when the server message already ends with one", () => {
    expect(sheetResyncToast({ ok: false, message: "Please add the Webhook URL in Shop Profile Settings." }).title).toBe(
      "Sheet row not updated: Please add the Webhook URL in Shop Profile Settings. It is pending on the Sheets page."
    );
  });
});
