import { describe, it, expect, vi } from "vitest";
import { fetchAppsScriptWebhook, isAppsScriptWebhookUrl } from "@/lib/apps-script-webhook";
import { testWebhookConnection } from "@/services/google-sheets-sync-service";
import { updateShopProfile } from "@/services/shop-profile-service";

const EXEC_URL = "https://script.google.com/macros/s/AKfycbx_abc-123/exec";

function response(status: number, body = "", headers: Record<string, string> = {}) {
  return new Response(status === 204 || (status >= 300 && status < 400) ? null : body, {
    status,
    headers,
  });
}

describe("isAppsScriptWebhookUrl", () => {
  it.each([
    EXEC_URL,
    "https://script.google.com/a/macros/example.com/s/AKfycbx_abc/exec",
    `  ${EXEC_URL}  `,
  ])("accepts %s", (url) => {
    expect(isAppsScriptWebhookUrl(url)).toBe(true);
  });

  it.each([
    "http://script.google.com/macros/s/AKfycbx/exec",
    "https://script.google.com.evil.test/macros/s/AKfycbx/exec",
    "https://evil.test/macros/s/AKfycbx/exec",
    "https://script.google.com/macros/s/AKfycbx/dev",
    "https://script.google.com/macros/s/AKfycbx/exec/../../url",
    "https://user:pw@script.google.com/macros/s/AKfycbx/exec",
    "https://script.google.com:8443/macros/s/AKfycbx/exec",
    "http://169.254.169.254/latest/meta-data/",
    "http://127.0.0.1:55421/rest/v1/",
    "not a url",
  ])("rejects %s", (url) => {
    expect(isAppsScriptWebhookUrl(url)).toBe(false);
  });
});

describe("fetchAppsScriptWebhook", () => {
  it("follows a redirect to the Apps Script content host, switching POST to GET", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        response(302, "", { location: "https://script.googleusercontent.com/macros/echo?x=1" }),
      )
      .mockResolvedValueOnce(response(200, '{"ok":true}'));

    const res = await fetchAppsScriptWebhook(
      EXEC_URL,
      { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } },
      fetchFn,
    );

    expect(res.status).toBe(200);
    expect(fetchFn).toHaveBeenNthCalledWith(1, EXEC_URL, expect.objectContaining({ method: "POST", redirect: "manual" }));
    expect(fetchFn).toHaveBeenNthCalledWith(
      2,
      "https://script.googleusercontent.com/macros/echo?x=1",
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
    expect(fetchFn.mock.calls[1][1].body).toBeUndefined();
  });

  it("refuses a redirect off Google Apps Script hosts", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(response(302, "", { location: "http://169.254.169.254/latest/meta-data/" }));

    await expect(fetchAppsScriptWebhook(EXEC_URL, { method: "GET" }, fetchFn)).rejects.toThrow(
      /outside Google Apps Script/,
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("never fetches a URL that is not an Apps Script web app", async () => {
    const fetchFn = vi.fn();
    await expect(
      fetchAppsScriptWebhook("http://127.0.0.1:55421/rest/v1/", { method: "GET" }, fetchFn),
    ).rejects.toThrow(/Not a Google Apps Script web app URL/);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("testWebhookConnection (SSRF guard)", () => {
  it("refuses an internal URL without fetching it", async () => {
    const fetchFn = vi.fn();
    const res = await testWebhookConnection("http://169.254.169.254/latest/meta-data/", { fetchFn });

    expect(res.success).toBe(false);
    expect(res.message).toMatch(/Google Apps Script/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("does not echo the remote body back to the caller", async () => {
    const secret = "internal-secret-body";
    const okFetch = vi.fn().mockResolvedValue(response(200, JSON.stringify({ status: "online", secret })));
    const failFetch = vi.fn().mockResolvedValue(response(500, secret));

    const ok = await testWebhookConnection(EXEC_URL, { fetchFn: okFetch });
    const fail = await testWebhookConnection(EXEC_URL, { fetchFn: failFetch });

    expect(ok.success).toBe(true);
    expect(JSON.stringify(ok)).not.toContain(secret);
    expect(fail.success).toBe(false);
    expect(fail.message).toContain("500");
    expect(JSON.stringify(fail)).not.toContain(secret);
  });
});

describe("shop profile webhook URL", () => {
  it("rejects saving a webhook URL that is not an Apps Script web app", async () => {
    const db = { from: vi.fn() };
    await expect(
      updateShopProfile(db as never, "ws-1", "shop-1", {
        google_sheets_webhook_url: "https://evil.test/collect",
      }),
    ).rejects.toThrow(/Google Apps Script/);
    expect(db.from).not.toHaveBeenCalled();
  });
});
