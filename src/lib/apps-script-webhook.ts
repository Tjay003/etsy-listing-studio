/**
 * The Google Sheets export only talks to a Google Apps Script web app, the one
 * the app's own template deploys. Restricting the URL keeps the server from
 * fetching arbitrary addresses on a signed-in user's behalf (SSRF).
 */

const WEBHOOK_HOST = "script.google.com";
// A web app's /exec URL. Workspace accounts get the /a/macros/<domain>/ form.
const WEBHOOK_PATH = /^\/(?:a\/macros\/[A-Za-z0-9.-]+|macros)\/s\/[A-Za-z0-9_-]+\/exec$/;
// Apps Script answers /exec with a redirect to its content host.
const REDIRECT_HOSTS = new Set([WEBHOOK_HOST, "script.googleusercontent.com"]);
const MAX_REDIRECTS = 5;

export const APPS_SCRIPT_WEBHOOK_HINT =
  "Use a Google Apps Script web app URL like https://script.google.com/macros/s/<id>/exec";

export function isAppsScriptWebhookUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.hostname === WEBHOOK_HOST &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    WEBHOOK_PATH.test(url.pathname)
  );
}

/**
 * Fetches an Apps Script webhook, following redirects by hand so every hop
 * stays on a Google Apps Script host. Throws on any other URL.
 */
export async function fetchAppsScriptWebhook(
  webhookUrl: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!isAppsScriptWebhookUrl(webhookUrl)) {
    throw new Error(`Not a Google Apps Script web app URL. ${APPS_SCRIPT_WEBHOOK_HINT}`);
  }

  let url = new URL(webhookUrl.trim());
  let requestInit: RequestInit = { ...init, redirect: "manual" };

  for (let hop = 0; ; hop++) {
    const res = await fetchImpl(url.toString(), requestInit);
    if (res.status < 300 || res.status >= 400) return res;

    const location = res.headers?.get("location");
    if (!location) return res;
    if (hop >= MAX_REDIRECTS) throw new Error("Google Apps Script redirected too many times.");

    const next = new URL(location, url);
    if (next.protocol !== "https:" || !REDIRECT_HOSTS.has(next.hostname)) {
      throw new Error("Google Apps Script redirected to a host outside Google Apps Script.");
    }
    // 301/302/303 turn a POST into a GET without a body, as browsers do.
    if (res.status !== 307 && res.status !== 308) {
      const { body: _body, headers: _headers, ...rest } = requestInit;
      requestInit = { ...rest, method: "GET" };
    }
    url = next;
  }
}
