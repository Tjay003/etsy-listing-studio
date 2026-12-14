import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));
vi.mock("@/services/copywriting-service", () => ({
  getJobById: vi.fn(),
  getJobContext: vi.fn(),
}));

import { getApiAuthContext } from "@/lib/api-auth";
import { getJobById, getJobContext } from "@/services/copywriting-service";
import { GET as getJobContextRoute } from "@/app/api/workspaces/[workspaceId]/jobs/[jobId]/context/route";

describe("GET /api/workspaces/[workspaceId]/jobs/[jobId]/context", () => {
  it("includes serverPrompt and responseRules for copywriting jobs", async () => {
    vi.mocked(getApiAuthContext).mockResolvedValue({
      client: {} as never,
      user: { id: "worker-token", email: "" },
      workspaceId: "ws-1",
      activeShopId: "shop-1",
      authMethod: "worker_token",
    });
    vi.mocked(getJobById).mockResolvedValue({
      id: "job-1",
      workspace_id: "ws-1",
      product_id: "prod-1",
      kind: "copywriting.create",
      status: "processing",
      instruction: "SEO focus",
      target_fields: [],
      parent_draft_id: null,
    } as never);
    vi.mocked(getJobContext).mockResolvedValue({
      job: { id: "job-1" } as never,
      product: {
        id: "prod-1",
        title: "Brass Candle Holder",
        specs: { material: "Brass" },
        description_text: "Solid brass",
      } as never,
      shopProfile: { shop_name: "Atelier" } as never,
      images: [],
      parentDraft: null,
      evidenceSheet: {
        contactSheetBuffer: Buffer.from("img-bytes"),
        mimeType: "image/jpeg",
        width: 100,
        height: 100,
        manifest: { schema_version: 1, total_images: 1, images: [] },
      } as never,
    });

    const req = new Request("http://localhost/api/workspaces/ws-1/jobs/job-1/context");
    const res = await getJobContextRoute(req, {
      params: Promise.resolve({ workspaceId: "ws-1", jobId: "job-1" }),
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.context.serverPrompt).toContain("Brass Candle Holder");
    expect(data.context.serverPrompt).toContain("CopywritingResultDraftV1");
    expect(data.context.responseRules).toContain("CopywritingResultDraftV1");
  });
});
