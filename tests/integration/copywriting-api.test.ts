import { describe, it, expect } from "vitest";
import { createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";
import { ingestAliExpressProduct } from "@/services/ingest-service";
import { POST as enqueueJobRoute, GET as listJobsRoute } from "@/app/api/workspaces/[workspaceId]/jobs/route";
import { POST as cancelJobRoute } from "@/app/api/workspaces/[workspaceId]/jobs/[jobId]/cancel/route";
import { GET as getProductDraftsRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/drafts/route";
import { POST as approveDraftRoute } from "@/app/api/workspaces/[workspaceId]/products/[productId]/drafts/[draftId]/approve/route";
import { completeJob } from "@/services/copywriting-service";
import type { CopywritingResultDraftV1 } from "@/lib/domain/contracts";

describe("Copywriting API routes", () => {
  it("enqueues and lists jobs via HTTP endpoints", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [shop] = await listShopProfiles(op.client, workspaceId);

    const ingest = await ingestAliExpressProduct(op.client, {
      workspaceId,
      shopProfileId: shop.id,
      title: "Handcrafted Ceramic Mug",
      mainImages: ["https://ae01.alicdn.com/kf/S1.jpg"],
    });

    // Sign-in token for bearer header
    const token = (await op.client.auth.getSession()).data.session?.access_token;
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 1. Enqueue job
    const enqueueReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/jobs`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          productId: ingest.product.id,
          kind: "copywriting.create",
          instruction: "SEO focus on handcrafted gift mug",
        }),
      }
    );

    const enqueueRes = await enqueueJobRoute(enqueueReq, {
      params: Promise.resolve({ workspaceId }),
    });
    expect(enqueueRes.status).toBe(200);
    const enqueueData = await enqueueRes.json();
    expect(enqueueData.ok).toBe(true);
    expect(enqueueData.job.id).toBeTruthy();
    expect(enqueueData.job.product_id).toBe(ingest.product.id);

    // 2. List jobs
    const listReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/jobs?productId=${ingest.product.id}`,
      {
        method: "GET",
        headers: authHeaders,
      }
    );

    const listRes = await listJobsRoute(listReq, {
      params: Promise.resolve({ workspaceId }),
    });
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.ok).toBe(true);
    expect(listData.jobs.length).toBeGreaterThan(0);

    // 3. Complete job and check drafts route
    // Claim job first so it can be completed
    await op.client
      .from("jobs")
      .update({ status: "processing" })
      .eq("id", enqueueData.job.id);

    const validDraft: CopywritingResultDraftV1 = {
      listing: {
        title: "Ceramic Artisan Coffee Mug 350ml",
        description: "Handcrafted ceramic mug with smooth glaze.",
        tags: ["ceramic mug", "coffee cup"],
        category: "Home & Living > Kitchen & Dining > Drink & Barware > Drinkware > Mugs",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const completed = await completeJob(op.client, enqueueData.job.id, validDraft);

    // 4. GET drafts route
    const draftsReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${ingest.product.id}/drafts`,
      {
        method: "GET",
        headers: authHeaders,
      }
    );
    const draftsRes = await getProductDraftsRoute(draftsReq, {
      params: Promise.resolve({ workspaceId, productId: ingest.product.id }),
    });
    expect(draftsRes.status).toBe(200);
    const draftsData = await draftsRes.json();
    expect(draftsData.ok).toBe(true);
    expect(draftsData.drafts).toHaveLength(1);
    expect(draftsData.drafts[0].version).toBe(1);

    // 5. POST approve draft route
    const approveReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/products/${ingest.product.id}/drafts/${completed.draft.id}/approve`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ reviewNote: "Approved via API" }),
      }
    );
    const approveRes = await approveDraftRoute(approveReq, {
      params: Promise.resolve({
        workspaceId,
        productId: ingest.product.id,
        draftId: completed.draft.id,
      }),
    });
    expect(approveRes.status).toBe(200);
    const approveData = await approveRes.json();
    expect(approveData.ok).toBe(true);
    expect(approveData.draft.review_status).toBe("approved");

    // 6. Enqueue and cancel a job via POST /jobs/[jobId]/cancel
    const cancelEnqueueReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/jobs`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          productId: ingest.product.id,
          kind: "copywriting.create",
          instruction: "Job to cancel",
        }),
      }
    );
    const cancelEnqueueRes = await enqueueJobRoute(cancelEnqueueReq, {
      params: Promise.resolve({ workspaceId }),
    });
    expect(cancelEnqueueRes.status).toBe(200);
    const cancelEnqueueData = await cancelEnqueueRes.json();

    const cancelReq = new Request(
      `http://localhost:3000/api/workspaces/${workspaceId}/jobs/${cancelEnqueueData.job.id}/cancel`,
      {
        method: "POST",
        headers: authHeaders,
      }
    );
    const cancelRes = await cancelJobRoute(cancelReq, {
      params: Promise.resolve({ workspaceId, jobId: cancelEnqueueData.job.id }),
    });
    expect(cancelRes.status).toBe(200);
    const cancelData = await cancelRes.json();
    expect(cancelData.ok).toBe(true);
    expect(cancelData.job.status).toBe("cancelled");
    expect(cancelData.job.finished_at).toBeTruthy();
  });
});
