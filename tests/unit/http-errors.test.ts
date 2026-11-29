import { describe, expect, it, vi } from "vitest";
import { toHttpError } from "@/lib/http-errors";
import {
  DraftValidationError,
  ForbiddenError,
  InsufficientCreditsError,
  NotFoundError,
  TrialQuotaExceededError,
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
    const trial = new TrialQuotaExceededError(10, 10);
    expect(await read(trial)).toEqual({
      status: 402,
      body: {
        error: trial.message,
        code: "TRIAL_QUOTA_EXCEEDED",
        used: 10,
        limit: 10,
        settingsUrl: "/settings",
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
});
