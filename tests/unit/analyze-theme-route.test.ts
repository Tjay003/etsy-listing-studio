import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({ getApiAuthContext: vi.fn() }));
vi.mock("@/services/shop-profile-service", () => ({ getShopProfile: vi.fn() }));
vi.mock("@/services/theme-analysis-service", () => ({ analyzeInspoTheme: vi.fn() }));

import { getApiAuthContext } from "@/lib/api-auth";
import { analyzeInspoTheme } from "@/services/theme-analysis-service";
import * as route from "@/app/api/workspaces/[workspaceId]/shop-profiles/[shopId]/analyze-theme/route";
import {
  MAX_UPLOAD_BYTES,
  OVERSIZE_UPLOAD_MESSAGE,
  TOTAL_OVERSIZE_UPLOAD_MESSAGE,
} from "@/lib/single-file-upload";

function send(sizes: number[]) {
  const formData = new FormData();
  sizes.forEach((size, i) =>
    formData.append("files", new Blob([new Uint8Array(size)], { type: "image/png" }), `${i}.png`)
  );
  return route.POST(new Request("http://localhost/api/x", { method: "POST", body: formData }), {
    params: Promise.resolve({ workspaceId: "ws-1", shopId: "shop-1" }),
  });
}

describe("POST analyze-theme", () => {
  beforeEach(() => {
    vi.mocked(getApiAuthContext).mockResolvedValue({ client: {} } as never);
    vi.mocked(analyzeInspoTheme).mockReset();
    vi.mocked(analyzeInspoTheme).mockResolvedValue({ theme: "Soft light.", creditsDeducted: 3 });
  });

  it("runs on Node with the 300 s provider route limit", () => {
    expect(route.maxDuration).toBe(300);
    expect(route.runtime).toBe("nodejs");
  });

  it("refuses a single image over 4 MB with 422 before calling the provider", async () => {
    const res = await send([MAX_UPLOAD_BYTES + 1]);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe(OVERSIZE_UPLOAD_MESSAGE);
    expect(analyzeInspoTheme).not.toHaveBeenCalled();
  });

  it("refuses images that add up to more than 4 MB with 422", async () => {
    const third = Math.ceil(MAX_UPLOAD_BYTES / 3) + 1;
    const res = await send([third, third, third]);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe(TOTAL_OVERSIZE_UPLOAD_MESSAGE);
    expect(analyzeInspoTheme).not.toHaveBeenCalled();
  });

  it("analyzes images within the limits", async () => {
    const res = await send([1000, 2000]);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, theme: "Soft light." });
  });
});
