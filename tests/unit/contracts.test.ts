import { describe, it, expect } from "vitest";
import {
  validateCopywritingDraft,
  BUYER_COPY_BANNED_PATTERNS,
  type CopywritingResultDraftV1,
} from "@/lib/domain/contracts";

function validDraft(): CopywritingResultDraftV1 {
  return {
    listing: {
      title: "Minimal Ceramic Desk Vase",
      description: "A simple vase for a tidy shelf.\n\nDetails:\n- Ceramic finish",
      tags: ["desk vase", "minimal decor"],
      category: "Home & Living > Home Decor > Vases",
      price: null,
    },
    evidence: [],
    inspected_images: [],
    conflicts: [],
    omitted_fields: [],
    warnings: [],
  };
}

describe("contracts domain & validateCopywritingDraft", () => {
  it("accepts a conservative Etsy copywriting draft", () => {
    const issues = validateCopywritingDraft(validDraft());
    expect(issues).toEqual([]);
  });

  it("blocks unsupported contract shapes and Etsy limit violations", () => {
    const draft = validDraft();
    draft.listing.title = "x".repeat(141);
    draft.listing.tags = ["this tag is over twenty characters", "Duplicate", "duplicate"];
    draft.listing.price = "12.00" as never;

    const issues = validateCopywritingDraft(draft);
    const codes = issues.map((i) => i.code);

    expect(codes).toContain("title_too_long");
    expect(codes).toContain("tag_too_long");
    expect(codes).toContain("duplicate_tag");
    expect(codes).toContain("price_must_be_manual");
  });

  it("blocks internal source phrasing from buyer-facing descriptions", () => {
    const draft = validDraft();
    draft.listing.description =
      "Materials & Details\n- Shape: Rectangle, according to supplier specifications\n- Folded: No";

    const issues = validateCopywritingDraft(draft);
    const codes = issues.map((i) => i.code);

    expect(codes).toContain("source_attribution_in_copy");
    expect(codes).toContain("non_selling_supplier_field_in_copy");
  });

  it("enforces shop-specific custom banned phrases when provided", () => {
    const draft = validDraft();
    draft.listing.description = "A simple ceramic vase made by AliExpress supplier.";

    const issues = validateCopywritingDraft(draft, {
      bannedLanguage: "AliExpress, wholesale, cheap",
    });
    const codes = issues.map((i) => i.code);
    expect(codes).toContain("shop_banned_phrase_in_copy");
  });

  it("enforces missing fields and tags bounds (1 to 13)", () => {
    const emptyDraft = {
      listing: {
        title: "",
        description: "",
        tags: [],
        category: "",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const issues = validateCopywritingDraft(emptyDraft);
    const codes = issues.map((i) => i.code);
    expect(codes).toContain("missing_title");
    expect(codes).toContain("missing_description");
    expect(codes).toContain("missing_tags");
    expect(codes).toContain("missing_category");

    // Test too many tags (>13)
    const tooManyTagsDraft = validDraft();
    tooManyTagsDraft.listing.tags = Array.from({ length: 14 }, (_, i) => `tag-${i + 1}`);
    const tooManyIssues = validateCopywritingDraft(tooManyTagsDraft);
    expect(tooManyIssues.map((i) => i.code)).toContain("too_many_tags");
  });

  it("emits non-blocking warning when title exceeds 15 words", () => {
    const draft = validDraft();
    draft.listing.title = "One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen";
    const issues = validateCopywritingDraft(draft);
    const wordy = issues.find((i) => i.code === "title_wordy");
    expect(wordy).toBeDefined();
    expect(wordy?.severity).toBe("warning");
  });

  it("allows buyer assembly notes like 'tools not provided' while still blocking meta 'not provided' attribution", () => {
    const allowedDraft = validDraft();
    allowedDraft.listing.description =
      "Solid cherry veneer dining table. Adult assembly required; tools not provided.";
    const allowedCodes = validateCopywritingDraft(allowedDraft).map((i) => i.code);
    expect(allowedCodes).not.toContain("source_attribution_in_copy");

    const blockedDims = validDraft();
    blockedDims.listing.description = "Dining table. Dimensions are not provided.";
    expect(validateCopywritingDraft(blockedDims).map((i) => i.code)).toContain(
      "source_attribution_in_copy"
    );

    const blockedSupplier = validDraft();
    blockedSupplier.listing.description =
      "Dining table. Weight is not provided by the supplier.";
    expect(
      validateCopywritingDraft(blockedSupplier).map((i) => i.code)
    ).toContain("source_attribution_in_copy");
  });
});
