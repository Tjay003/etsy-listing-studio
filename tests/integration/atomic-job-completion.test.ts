import { describe, it, expect } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import {
  enqueueCopywritingJob,
  claimNextJob,
  completeJob,
  failJob,
  getListingDrafts,
} from "@/services/copywriting-service";
import { ConflictError } from "@/services/errors";
import { completeScenePromptJob, enqueueScenePromptsJob } from "@/services/scene-prompt-service";
import type { CopywritingResultDraftV1 } from "@/lib/domain/contracts";

let seq = 0;

async function seedProduct() {
  const op = await createOperator();
  const { workspaceId } = await ensureWorkspace(op.client);
  const [shop] = await listShopProfiles(op.client, workspaceId);
  const suffix = `${String(Date.now()).slice(-6)}${String(++seq).padStart(2, "0")}`;
  const { product } = await ingestAliExpressProduct(op.client, {
    workspaceId,
    shopProfileId: shop.id,
    sourceUrl: `https://www.aliexpress.us/item/10050088${suffix}.html`,
    sourceProductId: `10050088${suffix}`,
    title: "Atomic Completion Test Mug",
    mainImages: ["https://ae01.alicdn.com/kf/Satomic1.jpg"],
  });
  return { op, workspaceId, productId: product.id as string };
}

const validDraft: CopywritingResultDraftV1 = {
  listing: {
    title: "Handmade Ceramic Coffee Mug, 350ml Stoneware Cup",
    description: "A handcrafted stoneware mug.\n\n- Capacity: 350ml\n- Material: Ceramic",
    tags: ["ceramic mug", "stoneware cup", "coffee mug gift"],
    category: "Home & Living > Kitchen & Dining > Drinkware > Mugs",
    price: null,
  },
  evidence: [],
  inspected_images: [],
  conflicts: [],
  omitted_fields: [],
  warnings: [],
};

describe("Atomic job completion", () => {
  it("completing one job twice in parallel creates exactly one Listing Draft and both calls succeed", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    await claimNextJob(op.client, workspaceId);

    const [a, b] = await Promise.all([
      completeJob(op.client, job.id, validDraft),
      completeJob(op.client, job.id, validDraft),
    ]);

    expect(a.job.status).toBe("completed");
    expect(b.job.status).toBe("completed");
    expect(a.draft.id).toBe(b.draft.id);

    const drafts = await getListingDrafts(op.client, workspaceId, productId);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].version).toBe(1);
  });

  it("a retry after a successful completion returns the existing draft", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    await claimNextJob(op.client, workspaceId);

    const first = await completeJob(op.client, job.id, validDraft);
    const retry = await completeJob(op.client, job.id, validDraft);

    expect(retry.draft.id).toBe(first.draft.id);
    expect(await getListingDrafts(op.client, workspaceId, productId)).toHaveLength(1);
  });

  it("two different jobs for one product completed in parallel get versions 1 and 2", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job1 = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    const job2 = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    await claimNextJob(op.client, workspaceId);
    await claimNextJob(op.client, workspaceId);

    const results = await Promise.all([
      completeJob(op.client, job1.id, validDraft),
      completeJob(op.client, job2.id, validDraft),
    ]);

    expect(results.map((r) => r.draft.version).sort()).toEqual([1, 2]);
  });

  it("completing a job that is not processing (and not completed) is a ConflictError", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    await claimNextJob(op.client, workspaceId);
    await failJob(op.client, job.id, "worker crashed");

    await expect(completeJob(op.client, job.id, validDraft)).rejects.toBeInstanceOf(
      ConflictError
    );
    expect(await getListingDrafts(op.client, workspaceId, productId)).toHaveLength(0);
  });

  it("the complete_copywriting_job RPC refuses a non-member", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    await claimNextJob(op.client, workspaceId);

    const stranger = await createOperator();
    await ensureWorkspace(stranger.client);
    const { error } = await stranger.client.rpc("complete_copywriting_job", {
      p_job_id: job.id,
      p_draft: { title: "x" },
    });
    expect(error).not.toBeNull();

    const { data: row } = await adminClient()
      .from("jobs")
      .select("status")
      .eq("id", job.id)
      .single();
    expect(row?.status).toBe("processing");
  });
});

describe("Atomic scene-prompt job completion", () => {
  const pack = {
    analysis: null,
    flowPrompt: "flow prompt",
    flowReferenceImageId: null,
    prompts: [{ id: "p1", label: "Hero", tileNumber: 1, prompt: "a hero shot", referenceImageId: null }],
  };

  async function packsFor(jobId: string) {
    const { data } = await adminClient().from("scene_prompt_packs").select("id").eq("job_id", jobId);
    return data ?? [];
  }

  it("completing one scene.prompts job twice in parallel saves exactly one pack and both calls succeed", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueScenePromptsJob(op.client, workspaceId, productId);
    await claimNextJob(op.client, workspaceId);

    const [a, b] = await Promise.all([
      completeScenePromptJob(op.client, job.id, pack),
      completeScenePromptJob(op.client, job.id, pack),
    ]);

    expect(a.job.status).toBe("completed");
    expect(b.job.status).toBe("completed");
    expect(a.pack.id).toBe(b.pack.id);
    expect(await packsFor(job.id)).toHaveLength(1);
  });

  it("refuses to complete a scene.prompts job that is not processing", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueScenePromptsJob(op.client, workspaceId, productId);
    await claimNextJob(op.client, workspaceId);
    await failJob(op.client, job.id, "worker crashed");

    await expect(completeScenePromptJob(op.client, job.id, pack)).rejects.toBeInstanceOf(
      ConflictError
    );
    expect(await packsFor(job.id)).toHaveLength(0);
  });
});

describe("failJob is fenced to the processing attempt", () => {
  async function statusOf(jobId: string) {
    const { data } = await adminClient().from("jobs").select("status").eq("id", jobId).single();
    return data?.status;
  }

  it("does not fail a job that is already completed", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    await claimNextJob(op.client, workspaceId);
    await completeJob(op.client, job.id, validDraft);

    await expect(failJob(op.client, job.id, "late failure")).rejects.toBeInstanceOf(ConflictError);
    expect(await statusOf(job.id)).toBe("completed");
  });

  it("a stale worker cannot fail the job after another worker re-claimed it", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    const first = await claimNextJob(op.client, workspaceId);
    // Lease expired: re-queued and claimed again by a second worker (attempt 2).
    await adminClient()
      .from("jobs")
      .update({ updated_at: new Date(Date.now() - 20 * 60 * 1000).toISOString() })
      .eq("id", job.id);
    const second = await claimNextJob(op.client, workspaceId);
    expect(second?.attempts).toBe(2);

    await expect(
      failJob(op.client, job.id, "stale worker timeout", { attempt: first!.attempts })
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await statusOf(job.id)).toBe("processing");

    const failed = await failJob(op.client, job.id, "real failure", { attempt: second!.attempts });
    expect(failed.status).toBe("failed");
  });
});
