import { beforeEach, describe, it, expect, vi } from "vitest";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));
vi.mock("@/services/copywriting-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/copywriting-service")>();
  return {
    CloudCopyJobFailedError: actual.CloudCopyJobFailedError,
    enqueueCopywritingJob: vi.fn(),
    listJobs: vi.fn(),
  };
});

import { getApiAuthContext } from "@/lib/api-auth";
import {
  CloudCopyJobFailedError,
  enqueueCopywritingJob,
  type JobRecord,
} from "@/services/copywriting-service";
import { POST } from "@/app/api/workspaces/[workspaceId]/jobs/route";

const failedJob = {
  id: "job-1",
  workspace_id: "ws-1",
  product_id: "prod-1",
  kind: "copywriting.create",
  status: "failed",
  error: "Cloud copywriting failed. Gemini: HTTP 500",
} as JobRecord;

async function postCloudJob() {
  vi.mocked(getApiAuthContext).mockResolvedValue({
    client: {} as never,
    user: { id: "op-1", email: "op@studio.local" },
    workspaceId: "ws-1",
    activeShopId: "shop-1",
    authMethod: "session",
  } as never);
  const req = new Request("http://localhost/api/workspaces/ws-1/jobs", {
    method: "POST",
    body: JSON.stringify({ productId: "prod-1", mode: "cloud" }),
  });
  return POST(req, { params: Promise.resolve({ workspaceId: "ws-1" }) });
}

describe("POST /api/workspaces/[workspaceId]/jobs Cloud failures", () => {
  it("returns the failed job with 502 when the provider fails", async () => {
    vi.mocked(enqueueCopywritingJob).mockRejectedValue(
      new CloudCopyJobFailedError(failedJob, 502, new Error("boom"))
    );

    const res = await postCloudJob();
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.job.status).toBe("failed");
    // Raw provider text is logged, never returned.
    expect(data.error).not.toContain("HTTP 500");
    expect(data.job.error).not.toContain("HTTP 500");
    expect(data.error).toMatch(/try again/i);
  });

  it("returns a safe message on 500 and recognises the error by name", async () => {
    const raw = new Error('duplicate key value violates unique constraint "listing_drafts_pkey"');
    raw.name = "CloudCopyJobFailedError";
    Object.assign(raw, {
      status: 500,
      job: { ...failedJob, error: raw.message },
    });
    vi.mocked(enqueueCopywritingJob).mockRejectedValue(raw);

    const res = await postCloudJob();
    const data = await res.json();

    expect(res.status).toBe(500);
    expect(JSON.stringify(data)).not.toContain("duplicate key");
    expect(data.job.status).toBe("failed");
  });

  it("returns 422 when the draft fails validation", async () => {
    vi.mocked(enqueueCopywritingJob).mockRejectedValue(
      new CloudCopyJobFailedError(
        { ...failedJob, error: "Result validation failed: title too long" },
        422,
        new Error("invalid")
      )
    );

    const res = await postCloudJob();
    const data = await res.json();

    expect(res.status).toBe(422);
    expect(data.job.status).toBe("failed");
    expect(data.error).toMatch(/validation failed/);
  });
});
