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

  describe("Etsy character rules", () => {
    function codesFor(patch: Partial<CopywritingResultDraftV1["listing"]>) {
      const draft = validDraft();
      Object.assign(draft.listing, patch);
      return validateCopywritingDraft(draft).map((i) => i.code);
    }

    it.each(["rose gold ring", "mom's gift", "café décor", "t-shirt", "rock'n'roll", "Brand™ mug", "3 pack"])(
      "allows the tag %s",
      (tag) => {
        const codes = codesFor({ tags: [tag] });
        expect(codes).not.toContain("invalid_tag_characters");
        expect(codes).not.toContain("tag_invalid_start");
      },
    );

    it.each(["gift & wrap", "50% off", "#boho", "mug, cup", "cute 🌸 mug"])("blocks the tag %s", (tag) => {
      expect(codesFor({ tags: [tag] })).toContain("invalid_tag_characters");
    });

    it("names the tag and its bad characters", () => {
      const draft = validDraft();
      draft.listing.tags = ["gift & wrap"];
      const issue = validateCopywritingDraft(draft).find((i) => i.code === "invalid_tag_characters");
      expect(issue).toMatchObject({ field: "tags", severity: "blocking" });
      expect(issue?.message).toContain('"gift & wrap"');
      expect(issue?.message).toContain("&");
    });

    it.each(["-boho decor", "'90s style", "- gift"])("blocks a tag that starts with ' or -: %s", (tag) => {
      expect(codesFor({ tags: [tag] })).toContain("tag_invalid_start");
    });

    it("allows ' and - inside a tag", () => {
      expect(codesFor({ tags: ["mom's gift", "hand-made mug"] })).toEqual([]);
    });

    it.each(["Rose Gold Ring: Gift for Her", "Mug & Coaster Set", "Brand™ Vase, 20% Off + Free Gift", "Size 2+2=4 Kit"])(
      "allows the title %s",
      (title) => {
        const codes = codesFor({ title });
        expect(codes).not.toContain("invalid_title_characters");
        expect(codes).not.toContain("title_symbol_repeated");
      },
    );

    it.each(["Cute Mug 🌸 Gift", "Mug ★ Gift", "Price $20 Mug"])("blocks the title %s for its characters", (title) => {
      const issue = validateCopywritingDraft({ ...validDraft(), listing: { ...validDraft().listing, title } }).find(
        (i) => i.code === "invalid_title_characters",
      );
      expect(issue).toMatchObject({ field: "title", severity: "blocking" });
    });

    it.each([
      ["A: B: C", ":"],
      ["Mug & Coaster & Spoon", "&"],
      ["50% Off 20% Extra", "%"],
      ["Mug + Coaster + Spoon", "+"],
    ])("blocks the title %s for repeating %s", (title, symbol) => {
      const draft = validDraft();
      draft.listing.title = title;
      const issue = validateCopywritingDraft(draft).find((i) => i.code === "title_symbol_repeated");
      expect(issue).toMatchObject({ field: "title", severity: "blocking" });
      expect(issue?.message).toContain(`"${symbol}"`);
    });
  });
});
