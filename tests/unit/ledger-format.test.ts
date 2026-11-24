import { describe, expect, it } from "vitest";
import { actionLabel, creditsSpent, formatDelta } from "@/lib/ledger-format";

describe("ledger formatting", () => {
  it("labels actions and signs deltas", () => {
    expect(actionLabel({ action_type: "credit_topup" })).toBe("Credit top-up");
    expect(actionLabel({ action_type: "admin_adjustment" })).toBe("Admin credit grant");
    expect(actionLabel({ action_type: "credit_refund" })).toBe("Credit refund");
    expect(formatDelta(2000)).toBe("+2,000");
    expect(formatDelta(-16)).toBe("−16");
  });

  it("sums only usage entries as spent credits", () => {
    expect(
      creditsSpent([
        { action_type: "scene_generation", credits_delta: -4 },
        { action_type: "vision_copywriting", credits_delta: -1 },
        { action_type: "credit_topup", credits_delta: 500 },
        { action_type: "monthly_reset", credits_delta: 500 },
      ]),
    ).toBe(5);
  });
});
