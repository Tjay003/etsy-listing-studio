import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed, short-lived read links for `/api/storage/<key>` (server only).
 *
 * Google's servers (the Operator's Apps Script) cannot send the Operator's
 * session cookie, so a link carries `exp` (unix seconds) and `sig`
 * (HMAC-SHA256 hex of `${key}\n${exp}`) instead. The secret is
 * `STORAGE_LINK_SECRET`; with fewer than 32 characters signing is off: no link
 * is produced and every signature is rejected.
 */

const MIN_SECRET_LENGTH = 32;
const DEFAULT_TTL_SECONDS = 30 * 60;
/** Links further ahead than this were not minted by us (or are too long-lived). */
const MAX_FUTURE_SECONDS = 24 * 60 * 60;

export interface StorageLinkOptions {
  ttlSeconds?: number;
  /** Milliseconds since epoch; defaults to `Date.now()`. */
  now?: number;
  /** Defaults to `process.env.STORAGE_LINK_SECRET`. */
  secret?: string;
}

function resolveSecret(secret: string | undefined): string | null {
  const value = secret ?? process.env.STORAGE_LINK_SECRET ?? "";
  return value.length >= MIN_SECRET_LENGTH ? value : null;
}

function hmacHex(secret: string, key: string, exp: number): string {
  return createHmac("sha256", secret).update(`${key}\n${exp}`).digest("hex");
}

export function signStorageKey(
  key: string,
  { ttlSeconds = DEFAULT_TTL_SECONDS, now = Date.now(), secret }: StorageLinkOptions = {}
): { exp: number; sig: string } | null {
  const resolved = resolveSecret(secret);
  if (!resolved) return null;
  const exp = Math.floor(now / 1000) + Math.floor(ttlSeconds);
  return { exp, sig: hmacHex(resolved, key, exp) };
}

export function verifyStorageSignature(
  key: string,
  exp: number | string | null | undefined,
  sig: string | null | undefined,
  { now = Date.now(), secret }: Omit<StorageLinkOptions, "ttlSeconds"> = {}
): boolean {
  const resolved = resolveSecret(secret);
  if (!resolved || typeof sig !== "string" || !/^[0-9a-f]{64}$/.test(sig)) return false;

  const expText = typeof exp === "number" ? String(exp) : exp;
  if (typeof expText !== "string" || !/^\d{1,12}$/.test(expText)) return false;
  const expSeconds = Number(expText);

  const nowSeconds = Math.floor(now / 1000);
  if (expSeconds <= nowSeconds || expSeconds > nowSeconds + MAX_FUTURE_SECONDS) return false;

  const expected = Buffer.from(hmacHex(resolved, key, expSeconds), "hex");
  const given = Buffer.from(sig, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** `${origin}/api/storage/<encoded key>?exp=…&sig=…`, or `null` when signing is off. */
export function buildSignedStorageUrl(
  origin: string,
  key: string,
  opts: StorageLinkOptions = {}
): string | null {
  const signed = signStorageKey(key, opts);
  if (!signed) return null;
  const path = key.split("/").map(encodeURIComponent).join("/");
  const base = origin.replace(/\/+$/, "");
  return `${base}/api/storage/${path}?exp=${signed.exp}&sig=${signed.sig}`;
}
