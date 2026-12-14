import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({ getApiAuthContext: vi.fn() }));
vi.mock("@/services/ingest-service", () => ({ addManualProductImage: vi.fn() }));

import { getApiAuthContext } from "@/lib/api-auth";
import { addManualProductImage } from "@/services/ingest-service";
import { POST } from "@/app/api/workspaces/[workspaceId]/products/[productId]/images/route";
import { sniffImageType } from "@/lib/uploaded-image";
import { MAX_UPLOAD_BYTES } from "@/lib/single-file-upload";

const bytes = (...parts: Array<number[] | string>) =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === "string" ? Array.from(p, (c) => c.charCodeAt(0)) : p))
  );

const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const GIF = bytes("GIF89a", [0, 0]);
const WEBP = bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 ");
const AVIF = bytes([0, 0, 0, 0x1c], "ftypavif", [0, 0, 0, 0], "avifmif1miaf");
const HEIC = bytes([0, 0, 0, 0x18], "ftypheic", [0, 0, 0, 0], "mif1heic");
const HEIC_COMPAT = bytes([0, 0, 0, 0x18], "ftypmif1", [0, 0, 0, 0], "mif1heic");

describe("sniffImageType", () => {
  it.each([
    ["jpeg", JPEG, "image/jpeg"],
    ["png", PNG, "image/png"],
    ["gif", GIF, "image/gif"],
    ["webp", WEBP, "image/webp"],
    ["avif", AVIF, "image/avif"],
    ["heic", HEIC, "image/heic"],
    ["heic via compatible brand", HEIC_COMPAT, "image/heic"],
  ])("detects %s", (_name, buf, type) => {
    expect(sniffImageType(buf)).toBe(type);
  });

  it.each([
    ["html", bytes("<!doctype html><script>alert(1)</script>")],
    ["svg", bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ["mp4", bytes([0, 0, 0, 0x18], "ftypisom", [0, 0, 0, 0], "isomiso2")],
    ["empty", new Uint8Array()],
  ])("refuses %s", (_name, buf) => {
    expect(sniffImageType(buf)).toBeNull();
  });
});

describe("POST product photo", () => {
  beforeEach(() => {
    vi.mocked(getApiAuthContext).mockResolvedValue({ client: {} } as never);
    vi.mocked(addManualProductImage).mockReset();
    vi.mocked(addManualProductImage).mockResolvedValue({ id: "img-1" } as never);
  });

  async function upload(body: Uint8Array, type: string, name = "a.jpg") {
    const formData = new FormData();
    formData.append("file", new Blob([body], { type }), name);
    const req = new Request("http://localhost/api/x", { method: "POST", body: formData });
    return POST(req, { params: Promise.resolve({ workspaceId: "ws-1", productId: "prod-1" }) });
  }

  it("stores the sniffed type, not the client-declared one", async () => {
    const res = await upload(PNG, "text/html");
    expect(res.status).toBe(200);
    const call = vi.mocked(addManualProductImage).mock.calls[0][1];
    expect(call.file.contentType).toBe("image/png");
  });

  it("refuses a non-image dressed up as a JPEG with 422", async () => {
    const res = await upload(bytes("<html><script>x</script></html>"), "image/jpeg");
    expect(res.status).toBe(422);
    expect(addManualProductImage).not.toHaveBeenCalled();
  });

  it("refuses a photo over 4 MB with 422", async () => {
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    big.set(JPEG);
    const res = await upload(big, "image/jpeg");
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/4 MB/);
    expect(addManualProductImage).not.toHaveBeenCalled();
  });
});
