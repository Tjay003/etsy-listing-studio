import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));

import { rmSync } from "node:fs";
import path from "node:path";
import { getApiAuthContext } from "@/lib/api-auth";
import { UnauthorizedError } from "@/services/errors";
import { GET } from "@/app/api/storage/[...key]/route";
import {
  LocalDiskStorageService,
  LOCAL_STORAGE_ROOT,
} from "@/services/storage-service";

const WORKSPACE_ID = `vitest-ws-${Date.now()}`;
const OTHER_WORKSPACE_ID = `vitest-other-${Date.now()}`;
const PREFIX = `workspaces/${WORKSPACE_ID}/products/p1/raw`;

function call(segments: string[]) {
  return GET(new Request("http://localhost/api/storage/x"), {
    params: { key: segments },
  });
}

function own(...rest: string[]) {
  return [...PREFIX.split("/"), ...rest];
}

describe("GET /api/storage/[...key]", () => {
  beforeEach(() => {
    vi.mocked(getApiAuthContext).mockReset();
    vi.mocked(getApiAuthContext).mockResolvedValue({
      client: {} as never,
      user: { id: "user-1", email: "owner@example.com" },
      workspaceId: WORKSPACE_ID,
      activeShopId: "shop-1",
      authMethod: "session",
    });
  });

  afterAll(() => {
    rmSync(path.resolve(LOCAL_STORAGE_ROOT, "workspaces", WORKSPACE_ID), {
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
    expect(res.headers.get("Vary")).toBe("Cookie");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([1, 2, 3]));
  });

  it("rejects a signed-out request with 401", async () => {
    vi.mocked(getApiAuthContext).mockRejectedValue(new UnauthorizedError());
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
});
