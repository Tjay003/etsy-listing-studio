import { describe, expect, it } from "vitest";
import { buildRetryRequest } from "@/lib/job-retry";

const base = {
  product_id: "prod-1",
  instruction: "shorter title",
  target_fields: ["title"],
  parent_draft_id: "draft-1",
};

function body(req: ReturnType<typeof buildRetryRequest>) {
  return JSON.parse(String(req.init.body));
}

describe("buildRetryRequest", () => {
  it("retries a failed Cloud copy job in Cloud mode", () => {
    const req = buildRetryRequest("ws-1", {
      ...base,
      kind: "copywriting.tweak",
      executor: "direct_api",
    });
    expect(req.url).toBe("/api/workspaces/ws-1/jobs");
    expect(body(req)).toEqual({
      productId: "prod-1",
      kind: "copywriting.tweak",
      instruction: "shorter title",
      targetFields: ["title"],
      parentDraftId: "draft-1",
      mode: "cloud",
    });
  });

  it("re-queues a failed worker copy job for the worker", () => {
    const req = buildRetryRequest("ws-1", { ...base, kind: "copywriting.create", executor: "worker" });
    expect(body(req).mode).toBeUndefined();
  });

  it("retries scene prompt planning in the job's own mode", () => {
    const cloud = buildRetryRequest("ws-1", { ...base, kind: "scene.prompts", executor: "direct_api" });
    expect(cloud.url).toBe("/api/workspaces/ws-1/products/prod-1/scene-prompts");
    expect(body(cloud)).toEqual({ mode: "cloud" });

    const worker = buildRetryRequest("ws-1", { ...base, kind: "scene.prompts", executor: "worker" });
    expect(body(worker)).toEqual({});
  });
});
