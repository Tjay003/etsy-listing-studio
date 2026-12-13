const PARSE_BASE = "http://next.invalid";
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const AUTH_PATHS = ["/sign-in", "/auth"];

/**
 * Returns `value` when it is a same-origin path that is safe to redirect to
 * after sign-in, else null. Blocks absolute and protocol-relative URLs
 * (`//host`, `/\host`), any backslash or control character (browsers turn
 * `\` into `/` and drop tabs and newlines), and the sign-in and auth pages
 * themselves, so a `?next=` value can never become an open redirect or a loop.
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  if (value.includes("\\") || CONTROL_CHARS.test(value)) return null;

  let url: URL;
  try {
    url = new URL(value, PARSE_BASE);
  } catch {
    return null;
  }
  if (url.origin !== PARSE_BASE) return null;
  if (AUTH_PATHS.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`))) return null;

  return `${url.pathname}${url.search}${url.hash}`;
}
