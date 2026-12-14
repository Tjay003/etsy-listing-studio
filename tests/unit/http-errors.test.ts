import { describe, expect, it, vi } from "vitest";
import { toHttpError } from "@/lib/http-errors";
import {
  DraftValidationError,
  ForbiddenError,
  ImageProviderError,
  InsufficientCreditsError,
  NotFoundError,
  StorageQuotaExceededError,
  UnauthorizedError,
  ValidationError,
} from "@/services/errors";
import { AdminAuthError } from "@/lib/admin-auth";

async function read(err: unknown) {
  const res = toHttpError(err);
  return { status: res.status, body: await res.json() };
}

describe("toHttpError", () => {
  it("maps an untyped provider error mentioning tokens to 500, not 401", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { status, body } = await read(new Error("max tokens exceeded"));
    expect(status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("never leaks raw database error text on a 500", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { status, body } = await read(
      new Error('duplicate key value violates unique constraint "drafts_pkey"')
    );
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("drafts_pkey");
    spy.mockRestore();
  });

  it("maps typed errors to their status codes with their message", async () => {
    expect(await read(new UnauthorizedError("Authentication required"))).toEqual({
      status: 401,
      body: { error: "Authentication required" },
    });
    expect(await read(new ForbiddenError("Unauthorized workspace access"))).toEqual({
      status: 403,
      body: { error: "Unauthorized workspace access" },
    });
    expect(await read(new NotFoundError("Product"))).toEqual({
      status: 404,
      body: { error: "Product not found" },
    });
    expect(await read(new ValidationError("At least one photo is required"))).toEqual({
      status: 422,
      body: { error: "At least one photo is required" },
    });
    expect(await read(new AdminAuthError(403, "Forbidden"))).toEqual({
      status: 403,
      body: { error: "Forbidden" },
    });
  });

  it("keeps the 402 body shape for credit errors", async () => {
    expect(await read(new InsufficientCreditsError())).toEqual({
      status: 402,
      body: {
        error: "Insufficient credits",
        code: "INSUFFICIENT_CREDITS",
        settingsUrl: "/settings",
      },
    });
  });

  it("maps a full Workspace to 507 STORAGE_FULL with a Trash link", async () => {
    const GB = 1024 ** 3;
    expect(await read(new StorageQuotaExceededError(2 * GB, 2 * GB, "workspace_quota"))).toEqual({
      status: 507,
      body: {
        error: "Storage full: 2.0 of 2 GB used. Empty Trash or delete old products",
        code: "STORAGE_FULL",
        trashUrl: "/catalog?status=trashed",
        usedBytes: 2 * GB,
        quotaBytes: 2 * GB,
      },
    });

    const crossChunk = Object.assign(new Error("x"), {
      name: "StorageQuotaExceededError",
      usedBytes: GB,
      quotaBytes: GB,
      reason: "workspace_quota",
    });
    const byName = await read(crossChunk);
    expect(byName.status).toBe(507);
    expect(byName.body.code).toBe("STORAGE_FULL");
    expect(byName.body.error).toBe("Storage full: 1.0 of 1 GB used. Empty Trash or delete old products");
  });

  it("maps a full bucket to 507 STORAGE_BUCKET_FULL with no Trash link", async () => {
    expect(await read(new StorageQuotaExceededError(10, 100, "bucket_ceiling"))).toEqual({
      status: 507,
      body: {
        error: "Storage is temporarily full for all workspaces. Please try again later.",
        code: "STORAGE_BUCKET_FULL",
      },
    });
  });

  it("maps a result draft validation failure to 422 with its message", async () => {
    const { status, body } = await read(new DraftValidationError("Title is too long."));
    expect(status).toBe(422);
    expect(body.error).toBe("Result validation failed: Title is too long.");

    const byName = new Error("Result validation failed: x");
    byName.name = "DraftValidationError";
    expect((await read(byName)).status).toBe(422);
  });

  it("recognises typed errors by name across module boundaries", async () => {
    const err = new Error("Insufficient credits");
    err.name = "InsufficientCreditsError";
    expect((await read(err)).status).toBe(402);
  });

  it("maps ImageProviderError to its status code (429 / 502) both directly and across module boundaries", async () => {
    expect(
      await read(new ImageProviderError(429, "Google NanoBanana quota or rate limit reached."))
    ).toEqual({
      status: 429,
      body: { error: "Google NanoBanana quota or rate limit reached." },
    });

    expect(
      await read(new ImageProviderError(502, "OpenAI image error (400): bad request"))
    ).toEqual({
      status: 502,
      body: { error: "OpenAI image error (400): bad request" },
    });

    const crossChunk = Object.assign(new Error("Provider timed out"), {
      name: "ImageProviderError",
      status: 504,
    });
    expect(await read(crossChunk)).toEqual({
      status: 504,
      body: { error: "Provider timed out" },
    });
  });
});
