import { describe, it, expect } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import {
  enqueueCopywritingJob,
  claimNextJob,
  listJobs,
} from "@/services/copywriting-service";

const TWENTY_MIN_AGO = () => new Date(Date.now() - 20 * 60 * 1000).toISOString();

async function seedProduct() {
  const op = await createOperator();
  const { workspaceId } = await ensureWorkspace(op.client);
  const [shop] = await listShopProfiles(op.client, workspaceId);
  const suffix = String(Date.now()).slice(-8);
  const { product } = await ingestAliExpressProduct(op.client, {
    workspaceId,
    shopProfileId: shop.id,
    sourceUrl: `https://www.aliexpress.us/item/10050077${suffix}.html`,
    sourceProductId: `10050077${suffix}`,
    title: "Stale Lease Test Mug",
    mainImages: ["https://ae01.alicdn.com/kf/Sstale1.jpg"],
  });
  return { op, workspaceId, productId: product.id as string };
}

async function makeStale(jobId: string) {
  const { error } = await adminClient()
    .from("jobs")
    .update({ updated_at: TWENTY_MIN_AGO() })
    .eq("id", jobId);
  if (error) throw error;
}

describe("Job lease: stale processing jobs are reclaimed", () => {
  it("re-queues a stale worker job on claimNextJob, then fails it after a second stale period", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueCopywritingJob(op.client, workspaceId, { productId });

    const first = await claimNextJob(op.client, workspaceId);
    expect(first?.id).toBe(job.id);

    // Worker dies: no heartbeat for 20 minutes.
    await makeStale(job.id);

    const reclaimed = await claimNextJob(op.client, workspaceId);
    expect(reclaimed?.id).toBe(job.id);
    expect(reclaimed?.status).toBe("processing");

    // Worker dies again.
    await makeStale(job.id);

    const next = await claimNextJob(op.client, workspaceId);
    expect(next).toBeNull();

    const [failed] = await listJobs(op.client, workspaceId, { productId });
    expect(failed.id).toBe(job.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toBe("Worker stopped responding");
  });

  it("leaves a processing job with a fresh heartbeat alone", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const job = await enqueueCopywritingJob(op.client, workspaceId, { productId });
    await claimNextJob(op.client, workspaceId);

    const [listed] = await listJobs(op.client, workspaceId, { productId });
    expect(listed.id).toBe(job.id);
    expect(listed.status).toBe("processing");
  });

  it("marks a stale Cloud (direct_api) job failed when jobs are listed", async () => {
    const { op, workspaceId, productId } = await seedProduct();
    const now = new Date().toISOString();
    const { data: job, error } = await adminClient()
      .from("jobs")
      .insert({
        workspace_id: workspaceId,
        product_id: productId,
        kind: "copywriting.create",
        status: "processing",
        executor: "direct_api",
        started_at: now,
        created_at: now,
        updated_at: TWENTY_MIN_AGO(),
      })
      .select()
      .single();
    if (error) throw error;

    const [listed] = await listJobs(op.client, workspaceId, { productId });
    expect(listed.id).toBe(job.id);
    expect(listed.status).toBe("failed");
    expect(listed.error).toBeTruthy();
  });
});
