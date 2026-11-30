import { describe, expect, it } from "vitest";
import { pickStudioInitialJob } from "@/lib/job-retry";

const job = (status: string, created_at: string, kind = "copywriting.create") =>
  ({ id: `${status}-${created_at}`, status, created_at, kind }) as never;

describe("pickStudioInitialJob", () => {
  it("prefers a queued or processing job", () => {
    const running = job("processing", "2026-12-01T10:00:00Z");
    expect(pickStudioInitialJob(running, job("failed", "2026-12-01T11:00:00Z"), [])).toBe(running);
  });

  it("brings back a failed copy job after reload so its Retry banner shows", () => {
    const failed = job("failed", "2026-12-01T10:00:00Z");
    expect(pickStudioInitialJob(null, failed, [])).toBe(failed);
  });

  it("hides a failed job once a newer draft exists", () => {
    const failed = job("failed", "2026-12-01T10:00:00Z");
    const drafts = [{ created_at: "2026-12-01T10:05:00Z" }];
    expect(pickStudioInitialJob(null, failed, drafts)).toBeNull();
  });

  it("keeps a failed job that is newer than every draft", () => {
    const failed = job("failed", "2026-12-01T10:00:00Z");
    const drafts = [{ created_at: "2026-12-01T09:00:00Z" }];
    expect(pickStudioInitialJob(null, failed, drafts)).toBe(failed);
  });

  it("ignores completed and cancelled jobs", () => {
    expect(pickStudioInitialJob(null, job("completed", "2026-12-01T10:00:00Z"), [])).toBeNull();
    expect(pickStudioInitialJob(null, job("cancelled", "2026-12-01T10:00:00Z"), [])).toBeNull();
  });
});
