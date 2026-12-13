import { describe, it, expect } from "vitest";
// Importing the jobs CLI used to load .env.local (hosted Supabase, R2 and AI keys)
// into the test process as a side effect of the import.
import "@/cli/jobs";
import { HOSTED_SECRET_ENV_KEYS, assertLocalSupabaseUrl } from "../helpers/setup";

describe("test environment guard", () => {
  it("points every Supabase URL at the local stack", () => {
    for (const key of ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"]) {
      const host = new URL(process.env[key] ?? "").hostname;
      expect(["127.0.0.1", "localhost"]).toContain(host);
    }
  });

  it("keeps hosted secrets out of the test process, even after importing the jobs CLI", () => {
    for (const key of HOSTED_SECRET_ENV_KEYS) {
      expect(process.env[key], key).toBeUndefined();
    }
  });

  it("refuses a hosted Supabase URL", () => {
    expect(() => assertLocalSupabaseUrl("SUPABASE_URL", "https://abc.supabase.co")).toThrow(
      /SUPABASE_URL must point at the local Supabase stack/,
    );
    expect(() => assertLocalSupabaseUrl("SUPABASE_URL", "http://127.0.0.1:55421")).not.toThrow();
    expect(() => assertLocalSupabaseUrl("SUPABASE_URL", "http://localhost:55421")).not.toThrow();
  });
});
