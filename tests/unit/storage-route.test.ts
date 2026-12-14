import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getVerifiedSessionClient: vi.fn(),
}));

import { rmSync } from "node:fs";
import path from "node:path";
import { getVerifiedSessionClient } from "@/lib/api-auth";
import { UnauthorizedError } from "@/services/errors";
import { GET } from "@/app/api/storage/[...key]/route";
import { signStorageKey } from "@/lib/storage-links";
import {
  LocalDiskStorageService,
  LOCAL_STORAGE_ROOT,
} from "@/services/storage-service";

const WORKSPACE_ID = `vitest-ws-${Date.now()}`;
const OTHER_WORKSPACE_ID = `vitest-other-${Date.now()}`;
const SECOND_WORKSPACE_ID = `vitest-second-${Date.now()}`;
const PREFIX = `workspaces/${WORKSPACE_ID}/products/p1/raw`;

/** Workspaces the signed-in caller belongs to (is_workspace_member). */
let memberOf: Set<string>;
const rpc = vi.fn(async (fn: string, args: { ws: string }) => ({
  data: fn === "is_workspace_member" && memberOf.has(args.ws),
  error: null,
}));

function call(segments: string[]) {
  return GET(new Request("http://localhost/api/storage/x"), {
    params: Promise.resolve({ key: segments }),
  });
}

function own(...rest: string[]) {
  return [...PREFIX.split("/"), ...rest];
}

describe("GET /api/storage/[...key]", () => {
  beforeEach(() => {
    memberOf = new Set([WORKSPACE_ID]);
    rpc.mockClear();
    vi.mocked(getVerifiedSessionClient).mockReset();
    vi.mocked(getVerifiedSessionClient).mockResolvedValue({ rpc } as never);
  });

  afterAll(() => {
    rmSync(path.resolve(LOCAL_STORAGE_ROOT, "workspaces", WORKSPACE_ID), {
      recursive: true,
      force: true,
    });
    rmSync(path.resolve(LOCAL_STORAGE_ROOT, "workspaces", SECOND_WORKSPACE_ID), {
      recursive: true,
      force: true,
    });
    rmSync(path.resolve(LOCAL_STORAGE_ROOT, "workspaces", OTHER_WORKSPACE_ID), {
      recursive: true,
      force: true,
    });
  });

  it("serves the caller's own image with its content type and private caching", async () => {
    await new LocalDiskStorageService().upload({
      key: `${PREFIX}/photo.png`,
      body: Buffer.from([1, 2, 3]),
      contentType: "image/png",
    });
    const res = await call(own("photo.png"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=86400");
    expect(res.headers.get("Vary")).toBe("Cookie, Authorization");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Disposition")).toBeNull();
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([1, 2, 3]));
  });

  it("rejects a signed-out request with 401", async () => {
    vi.mocked(getVerifiedSessionClient).mockRejectedValue(new UnauthorizedError());
    await new LocalDiskStorageService().upload({
      key: `${PREFIX}/secret.png`,
      body: Buffer.from([7]),
    });
    expect((await call(own("secret.png"))).status).toBe(401);
  });

  it("returns 404 for another workspace's existing key", async () => {
    const foreignKey = `workspaces/${OTHER_WORKSPACE_ID}/products/p2/raw/photo.png`;
    await new LocalDiskStorageService().upload({
      key: foreignKey,
      body: Buffer.from([4, 5, 6]),
      contentType: "image/png",
    });
    expect((await call(foreignKey.split("/"))).status).toBe(404);
  });

  it("serves files from every workspace the caller is a member of", async () => {
    memberOf.add(SECOND_WORKSPACE_ID);
    const key = `workspaces/${SECOND_WORKSPACE_ID}/products/p3/raw/photo.png`;
    await new LocalDiskStorageService().upload({
      key,
      body: Buffer.from([8]),
      contentType: "image/png",
    });
    expect((await call(key.split("/"))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("is_workspace_member", { ws: SECOND_WORKSPACE_ID });
  });

  it("downloads non-image stored types instead of rendering them", async () => {
    await new LocalDiskStorageService().upload({
      key: `${PREFIX}/page.html`,
      body: Buffer.from("<script>alert(1)</script>"),
      contentType: "text/html",
    });
    const res = await call(own("page.html"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("Content-Disposition")).toBe("attachment");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("returns 404 for keys outside any workspace prefix", async () => {
    expect((await call(["vitest-route", "photo.png"])).status).toBe(404);
    // A workspace id that merely starts with the caller's id is someone else's.
    expect((await call([`workspaces`, `${WORKSPACE_ID}x`, "photo.png"])).status).toBe(404);
  });

  it("falls back to extension-based content type", async () => {
    await new LocalDiskStorageService().upload({
      key: `${PREFIX}/pic.webp`,
      body: Buffer.from([9]),
    });
    const res = await call(own("pic.webp"));
    expect(res.headers.get("Content-Type")).toBe("image/webp");
  });

  it("returns 404 for missing objects", async () => {
    expect((await call(own("missing.png"))).status).toBe(404);
  });

  it("blocks path traversal", async () => {
    expect((await call(["..", "package.json"])).status).toBe(400);
    expect((await call([...own(), "..%2F..%2Fpackage.json"])).status).toBe(400);
    expect((await call([...own(), "..\\..\\package.json"])).status).toBe(400);
    expect((await call([])).status).toBe(400);
  });

  describe("signed links (no session)", () => {
    const SECRET = "route-test-secret-0123456789abcdef0123456789";
    const originalSecret = process.env.STORAGE_LINK_SECRET;

    function callSigned(segments: string[], query: { exp: string | number; sig: string }) {
      const qs = new URLSearchParams({ exp: String(query.exp), sig: query.sig });
      return GET(new Request(`http://localhost/api/storage/x?${qs}`), {
        params: Promise.resolve({ key: segments }),
      });
    }

    beforeEach(() => {
      process.env.STORAGE_LINK_SECRET = SECRET;
      // A signed request carries no cookie: any session lookup would fail.
      vi.mocked(getVerifiedSessionClient).mockRejectedValue(new UnauthorizedError());
    });

    afterAll(() => {
      if (originalSecret === undefined) delete process.env.STORAGE_LINK_SECRET;
      else process.env.STORAGE_LINK_SECRET = originalSecret;
    });

    it("serves a validly signed key without a session, uncached", async () => {
      const key = `${PREFIX}/signed.png`;
      await new LocalDiskStorageService().upload({
        key,
        body: Buffer.from([1, 1, 2]),
        contentType: "image/png",
      });
      const signed = signStorageKey(key)!;
      const res = await callSigned(key.split("/"), signed);
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      expect(res.headers.get("Content-Type")).toBe("image/png");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([1, 1, 2]));
      expect(getVerifiedSessionClient).not.toHaveBeenCalled();
    });

    it("keeps the download rule for non-image types", async () => {
      const key = `${PREFIX}/signed.html`;
      await new LocalDiskStorageService().upload({
        key,
        body: Buffer.from("<script>alert(1)</script>"),
        contentType: "text/html",
      });
      const res = await callSigned(key.split("/"), signStorageKey(key)!);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
      expect(res.headers.get("Content-Disposition")).toBe("attachment");
    });

    it("returns 404 for a tampered signature", async () => {
      const key = `${PREFIX}/signed.png`;
      const { exp, sig } = signStorageKey(key)!;
      const tampered = `${sig.slice(0, -1)}${sig.endsWith("0") ? "1" : "0"}`;
      expect((await callSigned(key.split("/"), { exp, sig: tampered })).status).toBe(404);
    });

    it("returns 404 for a signature of another key", async () => {
      const key = `${PREFIX}/signed.png`;
      const signed = signStorageKey(`${PREFIX}/other.png`)!;
      expect((await callSigned(key.split("/"), signed)).status).toBe(404);
    });

    it("returns 404 for an expired link", async () => {
      const key = `${PREFIX}/signed.png`;
      const signed = signStorageKey(key, { now: Date.now() - 3_600_000, ttlSeconds: 60 })!;
      expect((await callSigned(key.split("/"), signed)).status).toBe(404);
    });

    it("returns 404 when signing is off, even for a once-valid link", async () => {
      const key = `${PREFIX}/signed.png`;
      const signed = signStorageKey(key)!;
      delete process.env.STORAGE_LINK_SECRET;
      expect((await callSigned(key.split("/"), signed)).status).toBe(404);
    });

    it("returns 404 for a signed key outside workspaces/", async () => {
      const key = "vitest-route/photo.png";
      expect((await callSigned(key.split("/"), signStorageKey(key)!)).status).toBe(404);
      const short = `workspaces/${WORKSPACE_ID}`;
      expect((await callSigned(short.split("/"), signStorageKey(short)!)).status).toBe(404);
    });

    it("returns 400 for traversal segments before checking the signature", async () => {
      const key = "workspaces/../package.json";
      expect((await callSigned(key.split("/"), signStorageKey(key)!)).status).toBe(400);
    });

    it("returns 404 for a signed link to a missing object", async () => {
      const key = `${PREFIX}/nope.png`;
      expect((await callSigned(key.split("/"), signStorageKey(key)!)).status).toBe(404);
    });

    it("leaves unsigned requests on the session path (401 with no session)", async () => {
      expect((await call(own("signed.png"))).status).toBe(401);
      expect(getVerifiedSessionClient).toHaveBeenCalled();
    });

    it("treats a lone exp or sig as an unsigned request", async () => {
      const key = `${PREFIX}/signed.png`;
      const { sig } = signStorageKey(key)!;
      const res = await GET(new Request(`http://localhost/api/storage/x?sig=${sig}`), {
        params: Promise.resolve({ key: key.split("/") }),
      });
      expect(res.status).toBe(401);
    });
  });
});
