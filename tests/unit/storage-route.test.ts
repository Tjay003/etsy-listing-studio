import { describe, it, expect, afterAll } from "vitest";
import { rmSync } from "node:fs";
import path from "node:path";
import { GET } from "@/app/api/storage/[...key]/route";
import {
  LocalDiskStorageService,
  LOCAL_STORAGE_ROOT,
} from "@/services/storage-service";

const PREFIX = `vitest-route-${Date.now()}`;

function call(segments: string[]) {
  return GET(new Request("http://localhost/api/storage/x"), {
    params: { key: segments },
  });
}

describe("GET /api/storage/[...key]", () => {
  afterAll(() => {
    rmSync(path.resolve(LOCAL_STORAGE_ROOT, PREFIX), { recursive: true, force: true });
  });

  it("serves a stored image with its content type", async () => {
    await new LocalDiskStorageService().upload({
      key: `${PREFIX}/photo.png`,
      body: Buffer.from([1, 2, 3]),
      contentType: "image/png",
    });
    const res = await call([PREFIX, "photo.png"]);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([1, 2, 3]));
  });

  it("falls back to extension-based content type", async () => {
    await new LocalDiskStorageService().upload({
      key: `${PREFIX}/pic.webp`,
      body: Buffer.from([9]),
    });
    const res = await call([PREFIX, "pic.webp"]);
    expect(res.headers.get("Content-Type")).toBe("image/webp");
  });

  it("returns 404 for missing objects", async () => {
    expect((await call([PREFIX, "missing.png"])).status).toBe(404);
  });

  it("blocks path traversal", async () => {
    expect((await call(["..", "package.json"])).status).toBe(400);
    expect((await call([PREFIX, "..%2F..%2Fpackage.json"])).status).toBe(400);
    expect((await call([PREFIX, "..\\..\\package.json"])).status).toBe(400);
    expect((await call([])).status).toBe(400);
  });
});
