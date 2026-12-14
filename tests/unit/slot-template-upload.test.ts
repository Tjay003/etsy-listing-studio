import { beforeEach, describe, expect, it, vi } from "vitest";

const upload = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/api-auth", () => ({ getApiAuthContext: vi.fn() }));
vi.mock("@/services/storage-service", () => ({ getStorageService: () => ({ upload }) }));

import { getApiAuthContext } from "@/lib/api-auth";
import { POST } from "@/app/api/workspaces/[workspaceId]/shop-profiles/[shopId]/slot-template/route";
import { assertZeroMetadataAndC2PA } from "@/services/image-metadata-scrubber";
import { createGpsJpeg } from "../helpers/synthetic-images";

const send = (body: BlobPart, type: string) => {
  const form = new FormData();
  form.append("file", new File([body], "template", { type }));
  return POST(new Request("http://app.local/x", { method: "POST", body: form }), {
    params: Promise.resolve({ workspaceId: "ws-1", shopId: "shop-1" }),
  });
};

describe("POST slot template", () => {
  beforeEach(() => {
    upload.mockClear();
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { id: "shop-1" }, error: null }) };
    vi.mocked(getApiAuthContext).mockResolvedValue({ client: { from: () => query } } as never);
  });

  it("stores the photo without metadata, typed from its bytes", async () => {
    const res = await send(new Uint8Array(await createGpsJpeg()), "image/png");
    expect(res.status).toBe(200);
    const stored = upload.mock.calls[0][0];
    expect(stored.contentType).toBe("image/jpeg");
    expect(stored.key).toMatch(/\.jpg$/);
    await assertZeroMetadataAndC2PA(stored.body);
  });

  it("refuses a file that only claims to be an image", async () => {
    const res = await send("<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml");
    expect(res.status).toBe(422);
    expect(upload).not.toHaveBeenCalled();
  });
});
