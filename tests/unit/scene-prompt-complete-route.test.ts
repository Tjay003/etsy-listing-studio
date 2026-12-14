import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));
vi.mock("@/services/copywriting-service", () => ({
  getJobById: vi.fn(),
  completeJob: vi.fn(),
}));
vi.mock("@/services/scene-prompt-service", () => ({
  resolveTileToImageId: vi.fn(() => null),
  completeScenePromptJob: vi.fn(),
}));

import { getApiAuthContext } from "@/lib/api-auth";
import { completeJob, getJobById } from "@/services/copywriting-service";
import { completeScenePromptJob } from "@/services/scene-prompt-service";
import { ConflictError, DraftValidationError } from "@/services/errors";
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
    { params: Promise.resolve({ workspaceId: "ws-1", jobId: "job-1" }) }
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
    vi.mocked(completeScenePromptJob).mockImplementation(async (_db, _jobId, result) => ({
      pack: { id: "pack-1", ...result } as never,
      job: { ...processingJob, status: "completed" } as never,
    }));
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
    const [, jobId, saved] = vi.mocked(completeScenePromptJob).mock.calls[0];
    expect(jobId).toBe("job-1");
    expect(saved.flowReferenceImageId).toBe(OWN_REF);
    expect(saved.prompts.map((p) => p.referenceImageId)).toEqual([OWN_REF, OWN_OTHER]);
  });

  it("completes through the transactional completeScenePromptJob and returns the pack", async () => {
    auth(fakeClient());

    const res = await post({ flowPrompt: "flow", prompts: [] });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.pack.id).toBe("pack-1");
    expect(data.job.status).toBe("completed");
  });

  it("returns 409 when the job is neither processing nor completed", async () => {
    auth(fakeClient());
    vi.mocked(completeScenePromptJob).mockRejectedValueOnce(
      new ConflictError("Job is failed; only a processing job can be completed.")
    );

    const res = await post({ flowPrompt: "flow", prompts: [] });

    expect(res.status).toBe(409);
  });
});

describe("POST jobs/[jobId]/complete (copywriting)", () => {
  it("returns 422, not 500, when the result draft fails validation", async () => {
    vi.clearAllMocks();
    auth(fakeClient());
    vi.mocked(getJobById).mockResolvedValue({ ...processingJob, kind: "copywriting.create" } as never);
    vi.mocked(completeJob).mockRejectedValueOnce(new DraftValidationError("Title is too long."));

    const res = await post({ listing: {} });
    const data = await res.json();

    expect(res.status).toBe(422);
    expect(data.error).toMatch(/Title is too long/);
  });
});
