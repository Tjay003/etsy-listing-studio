import type { JobRecord } from "@/services/copywriting-service";

export interface RetryRequest {
  url: string;
  init: RequestInit;
}

type RetryableJob = Pick<
  JobRecord,
  "kind" | "product_id" | "instruction" | "target_fields" | "parent_draft_id" | "executor"
>;

/**
 * The request that enqueues a fresh copy of a failed job. A Cloud job
 * (`executor = 'direct_api'`) is retried in Cloud mode, so it never falls back
 * to the local worker queue.
 */
export function buildRetryRequest(workspaceId: string, job: RetryableJob): RetryRequest {
  const cloud = job.executor === "direct_api";
  const headers = { "Content-Type": "application/json" };

  if (job.kind === "scene.prompts") {
    return {
      url: `/api/workspaces/${workspaceId}/products/${job.product_id}/scene-prompts`,
      init: { method: "POST", headers, body: JSON.stringify(cloud ? { mode: "cloud" } : {}) },
    };
  }

  return {
    url: `/api/workspaces/${workspaceId}/jobs`,
    init: {
      method: "POST",
      headers,
      body: JSON.stringify({
        productId: job.product_id,
        kind: job.kind,
        instruction: job.instruction || undefined,
        targetFields: job.target_fields?.length ? job.target_fields : undefined,
        parentDraftId: job.parent_draft_id || undefined,
        ...(cloud ? { mode: "cloud" } : {}),
      }),
    },
  };
}
