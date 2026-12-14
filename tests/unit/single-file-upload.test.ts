import { describe, it, expect } from "vitest";
import {
  MAX_UPLOAD_BYTES,
  OVERSIZE_UPLOAD_MESSAGE,
  StorageFullError,
  errorMessageOf,
  findOversizedFile,
  isStorageFullError,
  readJsonOrThrow,
  uploadFilesOneByOne,
} from "@/lib/single-file-upload";

const FULL_MESSAGE = "Storage full: 2.0 of 2 GB used. Empty Trash or delete old products";


async function rejectionOf(p: Promise<unknown>): Promise<Error & { trashUrl?: string | null }> {
  try {
    await p;
  } catch (err) {
    return err as Error & { trashUrl?: string | null };
  }
  throw new Error("expected the promise to reject");
}

function storageFullResponse() {
  return Response.json(
    {
      error: FULL_MESSAGE,
      code: "STORAGE_FULL",
      trashUrl: "/catalog?status=trashed",
      usedBytes: 2 * 1024 ** 3,
      quotaBytes: 2 * 1024 ** 3,
    },
    { status: 507 }
  );
}

function fakeFile(name: string, size = 10) {
  return { name, size };
}

describe("uploadFilesOneByOne", () => {
  it("splits 6 files into 6 requests, one file each, results in input order", async () => {
    const files = Array.from({ length: 6 }, (_, i) => fakeFile(`photo-${i}.jpg`));
    const sent: string[][] = [];

    const results = await uploadFilesOneByOne(files, async (file) => {
      sent.push([file.name]);
      return `ok:${file.name}`;
    });

    expect(sent).toHaveLength(6);
    expect(sent.every((batch) => batch.length === 1)).toBe(true);
    expect(results.map((r) => (r.ok ? r.value : null))).toEqual(
      files.map((f) => `ok:${f.name}`)
    );
  });

  it("keeps at most `concurrency` requests in flight and reports each settled file", async () => {
    const files = Array.from({ length: 5 }, (_, i) => fakeFile(`scene-${i}.png`));
    let inFlight = 0;
    let peak = 0;
    const settled: number[] = [];

    await uploadFilesOneByOne(
      files,
      async () => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return true;
      },
      { concurrency: 2, onSettled: (index) => settled.push(index) }
    );

    expect(peak).toBe(2);
    expect(settled.sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it("a failed file does not stop the others", async () => {
    const files = [fakeFile("a.jpg"), fakeFile("b.jpg"), fakeFile("c.jpg")];
    const results = await uploadFilesOneByOne(files, async (file) => {
      if (file.name === "b.jpg") throw new Error("boom");
      return file.name;
    });

    expect(results[0]).toEqual({ ok: true, value: "a.jpg" });
    expect(results[1].ok).toBe(false);
    expect(!results[1].ok && results[1].error.message).toBe("boom");
    expect(results[2]).toEqual({ ok: true, value: "c.jpg" });
  });

  it("stops sending after the first storage-full error and marks the rest not uploaded", async () => {
    const files = Array.from({ length: 5 }, (_, i) => fakeFile(`p-${i}.jpg`));
    const sent: string[] = [];
    const results = await uploadFilesOneByOne(files, async (file, i) => {
      sent.push(file.name);
      if (i === 1) throw new StorageFullError(FULL_MESSAGE, "/catalog?status=trashed");
      return file.name;
    });

    expect(sent).toEqual(["p-0.jpg", "p-1.jpg"]);
    expect(results[0]).toEqual({ ok: true, value: "p-0.jpg" });
    expect(!results[1].ok && isStorageFullError(results[1].error)).toBe(true);
    for (const r of results.slice(2)) {
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error.message).toBe("Not uploaded");
      expect(!r.ok && isStorageFullError(r.error)).toBe(false);
    }
  });

  it("with concurrency, no new send starts once storage is full", async () => {
    const files = Array.from({ length: 6 }, (_, i) => fakeFile(`s-${i}.jpg`));
    let sends = 0;
    const settled: number[] = [];
    const results = await uploadFilesOneByOne(
      files,
      async (_file, i) => {
        sends++;
        await new Promise((r) => setTimeout(r, 5));
        if (i === 0) throw new StorageFullError(FULL_MESSAGE, null);
        return i;
      },
      { concurrency: 2, onSettled: (index) => settled.push(index) }
    );

    expect(sends).toBe(2);
    expect(results).toHaveLength(6);
    expect(results.every((r) => r !== undefined)).toBe(true);
    expect(settled.sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("findOversizedFile", () => {
  it("returns the first file over 4 MB", () => {
    const big = fakeFile("big.jpg", MAX_UPLOAD_BYTES + 1);
    expect(findOversizedFile([fakeFile("ok.jpg", MAX_UPLOAD_BYTES), big])).toBe(big);
    expect(findOversizedFile([fakeFile("ok.jpg", MAX_UPLOAD_BYTES)])).toBeUndefined();
  });

  it("uses the agreed operator-facing message", () => {
    expect(OVERSIZE_UPLOAD_MESSAGE).toBe(
      "This file is over 4 MB. Resize it or use a smaller export."
    );
  });
});

describe("readJsonOrThrow", () => {
  it("turns a non-JSON 413 body into the oversize message, not a parse error", async () => {
    const res = new Response("Request Entity Too Large", { status: 413 });
    await expect(readJsonOrThrow(res, "Upload failed")).rejects.toThrow(
      OVERSIZE_UPLOAD_MESSAGE
    );
  });

  it("surfaces the JSON `error` field of an error response", async () => {
    const res = Response.json({ error: "Product not found" }, { status: 404 });
    await expect(readJsonOrThrow(res, "Upload failed")).rejects.toThrow("Product not found");
  });

  it("falls back to the given message with the status for plain-text errors", async () => {
    const res = new Response("<html>Bad gateway</html>", { status: 502 });
    await expect(readJsonOrThrow(res, "Upload failed")).rejects.toThrow(
      "Upload failed (HTTP 502)"
    );
  });

  it("throws StorageFullError with message and trashUrl for a 507 STORAGE_FULL", async () => {
    const err = await rejectionOf(readJsonOrThrow(storageFullResponse(), "Upload failed"));
    expect(err).toBeInstanceOf(StorageFullError);
    expect(err.name).toBe("StorageFullError");
    expect(err.message).toBe(FULL_MESSAGE);
    expect(err.trashUrl).toBe("/catalog?status=trashed");
    expect(isStorageFullError(err)).toBe(true);
  });

  it("throws a plain Error for STORAGE_BUCKET_FULL (no Trash link)", async () => {
    const res = Response.json(
      {
        error: "Storage is temporarily full for all workspaces. Please try again later.",
        code: "STORAGE_BUCKET_FULL",
      },
      { status: 507 }
    );
    const err = await rejectionOf(readJsonOrThrow(res, "Upload failed"));
    expect(err).toBeInstanceOf(Error);
    expect(isStorageFullError(err)).toBe(false);
    expect(err.message).toBe(
      "Storage is temporarily full for all workspaces. Please try again later."
    );
  });

  it("isStorageFullError matches by name across bundles", () => {
    const e = new Error("x");
    e.name = "StorageFullError";
    expect(isStorageFullError(e)).toBe(true);
    expect(isStorageFullError(new Error("x"))).toBe(false);
    expect(isStorageFullError("nope")).toBe(false);
  });

  it("parses a JSON success body", async () => {
    const res = Response.json({ ok: true, id: "p1" });
    await expect(readJsonOrThrow<{ id: string }>(res, "x")).resolves.toEqual({
      ok: true,
      id: "p1",
    });
  });
});

describe("errorMessageOf", () => {
  it("keeps the 413 oversize mapping", async () => {
    const res = new Response("too big", { status: 413 });
    await expect(errorMessageOf(res, "Upload failed")).resolves.toBe(OVERSIZE_UPLOAD_MESSAGE);
  });

  it("returns the storage-full message for a 507", async () => {
    await expect(errorMessageOf(storageFullResponse(), "Upload failed")).resolves.toBe(
      FULL_MESSAGE
    );
  });
});
