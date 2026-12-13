import { describe, it, expect, afterEach } from "vitest";
import {
  signStorageKey,
  verifyStorageSignature,
  buildSignedStorageUrl,
} from "@/lib/storage-links";

const SECRET = "test-secret-0123456789abcdef0123456789abcdef";
const KEY = "workspaces/ws-1/products/p1/scenes/photo one.png";
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
const DAY = 24 * 60 * 60;

describe("storage-links", () => {
  const originalSecret = process.env.STORAGE_LINK_SECRET;
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.STORAGE_LINK_SECRET;
    else process.env.STORAGE_LINK_SECRET = originalSecret;
  });

  it("signs a key that then verifies", () => {
    const signed = signStorageKey(KEY, { now: NOW, secret: SECRET });
    expect(signed).not.toBeNull();
    expect(signed!.exp).toBe(Math.floor(NOW / 1000) + 1800);
    expect(signed!.sig).toMatch(/^[0-9a-f]{64}$/);
    expect(
      verifyStorageSignature(KEY, signed!.exp, signed!.sig, { now: NOW, secret: SECRET })
    ).toBe(true);
  });

  it("honours a custom ttl", () => {
    const signed = signStorageKey(KEY, { now: NOW, secret: SECRET, ttlSeconds: 60 });
    expect(signed!.exp).toBe(Math.floor(NOW / 1000) + 60);
  });

  it("reads the secret from STORAGE_LINK_SECRET by default", () => {
    process.env.STORAGE_LINK_SECRET = SECRET;
    const signed = signStorageKey(KEY, { now: NOW });
    expect(signed).not.toBeNull();
    expect(verifyStorageSignature(KEY, signed!.exp, signed!.sig, { now: NOW })).toBe(true);
  });

  it("rejects a different key, a changed exp or a different secret", () => {
    const { exp, sig } = signStorageKey(KEY, { now: NOW, secret: SECRET })!;
    const opts = { now: NOW, secret: SECRET };
    expect(verifyStorageSignature(`${KEY}x`, exp, sig, opts)).toBe(false);
    expect(verifyStorageSignature(KEY, exp + 1, sig, opts)).toBe(false);
    expect(
      verifyStorageSignature(KEY, exp, sig, { now: NOW, secret: `${SECRET}-other` })
    ).toBe(false);
  });

  it("rejects an expired link", () => {
    const { exp, sig } = signStorageKey(KEY, { now: NOW, secret: SECRET, ttlSeconds: 60 })!;
    expect(
      verifyStorageSignature(KEY, exp, sig, { now: NOW + 61_000, secret: SECRET })
    ).toBe(false);
  });

  it("rejects an exp more than 24 h ahead even with a valid signature", () => {
    const { exp, sig } = signStorageKey(KEY, {
      now: NOW,
      secret: SECRET,
      ttlSeconds: DAY + 60,
    })!;
    expect(verifyStorageSignature(KEY, exp, sig, { now: NOW, secret: SECRET })).toBe(false);
  });

  it("is off with a short or missing secret", () => {
    delete process.env.STORAGE_LINK_SECRET;
    const { exp, sig } = signStorageKey(KEY, { now: NOW, secret: SECRET })!;
    expect(signStorageKey(KEY, { now: NOW })).toBeNull();
    expect(signStorageKey(KEY, { now: NOW, secret: "short" })).toBeNull();
    expect(verifyStorageSignature(KEY, exp, sig, { now: NOW })).toBe(false);
    expect(verifyStorageSignature(KEY, exp, sig, { now: NOW, secret: "x".repeat(31) })).toBe(
      false
    );
  });

  it("rejects a non-hex, wrong-length or non-numeric signature input", () => {
    const { exp, sig } = signStorageKey(KEY, { now: NOW, secret: SECRET })!;
    const opts = { now: NOW, secret: SECRET };
    expect(verifyStorageSignature(KEY, exp, `${sig.slice(0, -1)}z`, opts)).toBe(false);
    expect(verifyStorageSignature(KEY, exp, sig.slice(0, 32), opts)).toBe(false);
    expect(verifyStorageSignature(KEY, exp, "", opts)).toBe(false);
    expect(verifyStorageSignature(KEY, exp, sig.toUpperCase(), opts)).toBe(false);
    expect(verifyStorageSignature(KEY, String(exp), sig, opts)).toBe(true);
    expect(verifyStorageSignature(KEY, `${exp}abc`, sig, opts)).toBe(false);
    expect(verifyStorageSignature(KEY, Number.NaN, sig, opts)).toBe(false);
  });

  it("builds a URL with encoded key segments", () => {
    const url = buildSignedStorageUrl("https://app.example.com", KEY, {
      now: NOW,
      secret: SECRET,
    });
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin).toBe("https://app.example.com");
    expect(parsed.pathname).toBe(
      "/api/storage/workspaces/ws-1/products/p1/scenes/photo%20one.png"
    );
    const exp = parsed.searchParams.get("exp")!;
    const sig = parsed.searchParams.get("sig")!;
    expect(verifyStorageSignature(KEY, exp, sig, { now: NOW, secret: SECRET })).toBe(true);
  });

  it("encodes reserved characters inside a segment", () => {
    const url = buildSignedStorageUrl("https://app.example.com/", "workspaces/w/a?b#c.png", {
      now: NOW,
      secret: SECRET,
    });
    expect(url).toContain("/api/storage/workspaces/w/a%3Fb%23c.png?exp=");
    expect(url).not.toContain("com//api");
  });

  it("returns null when signing is off", () => {
    delete process.env.STORAGE_LINK_SECRET;
    expect(buildSignedStorageUrl("https://app.example.com", KEY, { now: NOW })).toBeNull();
  });
});
