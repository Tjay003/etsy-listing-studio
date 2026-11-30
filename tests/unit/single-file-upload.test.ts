import { describe, it, expect } from "vitest";
import {
  MAX_UPLOAD_BYTES,
  OVERSIZE_UPLOAD_MESSAGE,
  findOversizedFile,
  readJsonOrThrow,
  uploadFilesOneByOne,
} from "@/lib/single-file-upload";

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

  it("parses a JSON success body", async () => {
    const res = Response.json({ ok: true, id: "p1" });
    await expect(readJsonOrThrow<{ id: string }>(res, "x")).resolves.toEqual({
      ok: true,
      id: "p1",
    });
  });
});
