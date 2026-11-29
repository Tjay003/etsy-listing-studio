import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));
vi.mock("@/services/copywriting-service", () => ({
  getJobById: vi.fn(),
  completeJob: vi.fn(),
  claimJobCompletion: vi.fn(),
  releaseJobCompletion: vi.fn(),
}));
vi.mock("@/services/scene-prompt-service", () => ({
  resolveTileToImageId: vi.fn(() => null),
  saveScenePromptPack: vi.fn(async (_db: unknown, params: Record<string, unknown>) => ({
    id: "pack-1",
    ...params,
  })),
}));

import { getApiAuthContext } from "@/lib/api-auth";
import {
  claimJobCompletion,
  getJobById,
  releaseJobCompletion,
} from "@/services/copywriting-service";
import { saveScenePromptPack } from "@/services/scene-prompt-service";
import { POST } from "@/app/api/workspaces/[workspaceId]/jobs/[jobId]/complete/route";

const OWN_REF = "img-own-ref";
const OWN_OTHER = "img-own-2";
const FOREIGN = "img-from-another-product";

const processingJob = {
  id: "job-1",
  workspace_id: "ws-1",
  product_id: "prod-1",
  kind: "scene.prompts",
  status: "processing",
};

function fakeClient(packs: Record<string, unknown>[] = []) {
  const rows: Record<string, unknown> = {
    source_products: { reference_image_id: OWN_REF },
    product_images: [
      { id: OWN_REF, role: "main", sort_index: 0 },
      { id: OWN_OTHER, role: "main", sort_index: 1 },
    ],
    scene_prompt_packs: packs,
  };
  return {
    from(table: string) {
      const data = rows[table];
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({
          data: Array.isArray(data) ? data[0] ?? null : data,
          error: null,
        }),
        then: (resolve: any, reject: any) =>
          Promise.resolve({ data, error: null }).then(resolve, reject),
      };
      return builder;
    },
  };
}

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/workspaces/ws-1/jobs/job-1/complete", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: { workspaceId: "ws-1", jobId: "job-1" } }
  );
}

function auth(client: unknown) {
  vi.mocked(getApiAuthContext).mockResolvedValue({
    client: client as never,
    user: { id: "owner", email: "" },
    workspaceId: "ws-1",
    activeShopId: "shop-1",
    authMethod: "worker_token",
  });
}

describe("POST jobs/[jobId]/complete (scene.prompts)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getJobById).mockResolvedValue(processingJob as never);
    vi.mocked(claimJobCompletion).mockResolvedValue({
      ...processingJob,
      status: "completed",
    } as never);
  });

  it("replaces reference image ids that are not the product's own with the product reference image", async () => {
    auth(fakeClient());

    const res = await post({
      flowPrompt: "flow",
      flowReferenceImageId: FOREIGN,
      prompts: [
        { id: "p1", prompt: "a", referenceImageId: FOREIGN },
        { id: "p2", prompt: "b", referenceImageId: OWN_OTHER },
      ],
    });

    expect(res.status).toBe(200);
    const saved = vi.mocked(saveScenePromptPack).mock.calls[0][1];
    expect(saved.flowReferenceImageId).toBe(OWN_REF);
    expect(saved.prompts.map((p) => p.referenceImageId)).toEqual([OWN_REF, OWN_OTHER]);
  });

  it("returns the existing pack (200) when the job was already completed", async () => {
    auth(fakeClient([{ id: "pack-existing", job_id: "job-1" }]));
    vi.mocked(claimJobCompletion).mockResolvedValue(null);
    vi.mocked(getJobById)
      .mockResolvedValueOnce(processingJob as never)
      .mockResolvedValueOnce({ ...processingJob, status: "completed" } as never);

    const res = await post({ flowPrompt: "flow", prompts: [] });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.pack.id).toBe("pack-existing");
    expect(saveScenePromptPack).not.toHaveBeenCalled();
  });

  it("returns 409 when the job is neither processing nor completed", async () => {
    auth(fakeClient());
    vi.mocked(claimJobCompletion).mockResolvedValue(null);
    vi.mocked(getJobById)
      .mockResolvedValueOnce(processingJob as never)
      .mockResolvedValueOnce({ ...processingJob, status: "failed" } as never);

    const res = await post({ flowPrompt: "flow", prompts: [] });

    expect(res.status).toBe(409);
    expect(saveScenePromptPack).not.toHaveBeenCalled();
  });

  it("releases the claim when saving the pack fails", async () => {
    auth(fakeClient());
    vi.mocked(releaseJobCompletion).mockResolvedValue(undefined);
    vi.mocked(saveScenePromptPack).mockRejectedValueOnce(new Error("db down"));

    const res = await post({ flowPrompt: "flow", prompts: [] });

    expect(res.status).toBe(500);
    expect(releaseJobCompletion).toHaveBeenCalledWith(expect.anything(), "job-1");
  });
});
