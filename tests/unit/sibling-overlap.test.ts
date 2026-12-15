import { describe, expect, it } from "vitest";
import { evaluateListingQuality } from "@/lib/copywriting/quality-eval";
import {
  evaluateSiblingOverlap,
  SHARED_TAGS_THRESHOLD,
  TITLE_OVERLAP_THRESHOLD,
} from "@/lib/copywriting/sibling-overlap";
import type { SiblingDraftContext } from "@/services/sibling-context-service";

function makeSibling(
  overrides: Partial<SiblingDraftContext> & { shopProfileId: string; shopName: string }
): SiblingDraftContext {
  return {
    productId: `prod-${overrides.shopProfileId}`,
    title: "",
    tags: [],
    descriptionExcerpt: "",
    ...overrides,
  };
}

describe("evaluateSiblingOverlap", () => {
  it("exports expected thresholds", () => {
    expect(TITLE_OVERLAP_THRESHOLD).toBe(0.6);
    expect(SHARED_TAGS_THRESHOLD).toBe(6);
  });

  it("returns null when there are no sibling drafts", () => {
    const draft = {
      title: "Brushed Brass Dome Desk Lamp for Study",
      tags: ["brass desk lamp", "bauhaus lamp"],
    };
    expect(evaluateSiblingOverlap(draft, [])).toBeNull();
    expect(evaluateSiblingOverlap(draft, undefined)).toBeNull();
  });

  it("enforces the exact 59% vs 60% title overlap boundary", () => {
    const baseWords = Array.from({ length: 100 }, (_, i) => `word${i}`);
    const sibling59 = makeSibling({
      shopProfileId: "shop-59",
      shopName: "Atelier 59",
      title: [...baseWords.slice(0, 59), ...Array.from({ length: 41 }, (_, i) => `other${i}`)].join(" "),
    });

    const at59 = evaluateSiblingOverlap(
      { title: baseWords.join(" "), tags: [] },
      [sibling59]
    );
    expect(at59).toBeNull();

    const sibling60 = makeSibling({
      shopProfileId: "shop-60",
      shopName: "Atelier 60",
      title: [...baseWords.slice(0, 60), ...Array.from({ length: 40 }, (_, i) => `alt${i}`)].join(" "),
    });

    const at60 = evaluateSiblingOverlap(
      { title: baseWords.join(" "), tags: [] },
      [sibling60]
    );
    expect(at60).not.toBeNull();
    expect(at60?.shopProfileId).toBe("shop-60");
    expect(at60?.shopName).toBe("Atelier 60");
    expect(at60?.titleOverlapRatio).toBe(0.6);
    expect(at60?.titleOverlapPercent).toBe(60);
    expect(at60?.triggersTitle).toBe(true);
    expect(at60?.triggersTags).toBe(false);
  });

  it("enforces the exact 5 vs 6 shared tags boundary with trim/lowercase normalization", () => {
    const draftTags = Array.from({ length: 13 }, (_, i) => `tag-${i + 1}`);

    const sibling5 = makeSibling({
      shopProfileId: "shop-5",
      shopName: "Five Tags Shop",
      title: "Completely Distinct Ceramic Vase",
      tags: ["  TAG-1 ", "Tag-2", "tag-3", "tag-4", "tag-5", "unique-a", "unique-b"],
    });
    expect(
      evaluateSiblingOverlap({ title: "Brushed Brass Lamp", tags: draftTags }, [sibling5])
    ).toBeNull();

    const sibling6 = makeSibling({
      shopProfileId: "shop-6",
      shopName: "Six Tags Shop",
      title: "Completely Distinct Ceramic Vase",
      tags: [
        "  TAG-1 ",
        "Tag-2",
        "tag-3",
        "tag-4",
        "tag-5",
        "TAG-6",
        "tag-6", // duplicate should count once
        "unique-c",
      ],
    });
    const warning = evaluateSiblingOverlap(
      { title: "Brushed Brass Lamp", tags: draftTags },
      [sibling6]
    );
    expect(warning).not.toBeNull();
    expect(warning?.shopProfileId).toBe("shop-6");
    expect(warning?.sharedTagCount).toBe(6);
    expect(warning?.sharedTags).toEqual([
      "tag-1",
      "tag-2",
      "tag-3",
      "tag-4",
      "tag-5",
      "tag-6",
    ]);
    expect(warning?.triggersTags).toBe(true);
    expect(warning?.triggersTitle).toBe(false);
  });

  it("normalizes punctuation, case, and excludes trivial stop words", () => {
    const siblingStopWordsOnly = makeSibling({
      shopProfileId: "shop-stop",
      shopName: "Stop Word Shop",
      title: "A, An, And, Are, As, At, Be, By, For, From, In, Is, It, Of, On, Or, The, To, With, Your, Our, Velvet Cushion",
    });

    expect(
      evaluateSiblingOverlap(
        {
          title: "The Brass Lamp for Your Study in an Architectural Room with Our Base",
          tags: [],
        },
        [siblingStopWordsOnly]
      )
    ).toBeNull();

    const siblingPunctuated = makeSibling({
      shopProfileId: "shop-punct",
      shopName: "Punctuated Shop",
      title: "BRUSHED-BRASS, Dome Desk-Lamp! (Warm Study Lighting)",
    });

    const warning = evaluateSiblingOverlap(
      {
        title: "Brushed Brass Dome Desk Lamp for the Study & Office",
        tags: [],
      },
      [siblingPunctuated]
    );
    // Draft non-stop words: brushed, brass, dome, desk, lamp, study, office (7)
    // Sibling non-stop words: brushed, brass, dome, desk, lamp, warm, study, lighting (8)
    // Intersection: brushed, brass, dome, desk, lamp, study (6) -> 6 / 7 = 85.7%
    expect(warning).not.toBeNull();
    expect(warning?.titleOverlapPercent).toBe(86);
    expect(warning?.triggersTitle).toBe(true);
  });

  it("returns 0 title overlap when either title has no non-stop words", () => {
    const sibling = makeSibling({
      shopProfileId: "shop-empty",
      shopName: "Empty Shop",
      title: "the and for with",
      tags: ["a", "b", "c", "d", "e", "f"],
    });
    const warning = evaluateSiblingOverlap(
      { title: "a an the", tags: ["a", "b", "c", "d", "e", "f"] },
      [sibling]
    );
    expect(warning?.titleOverlapRatio).toBe(0);
    expect(warning?.titleOverlapPercent).toBe(0);
    expect(warning?.triggersTitle).toBe(false);
    expect(warning?.triggersTags).toBe(true);
  });

  it("selects the highest-overlap sibling across multiple shops", () => {
    const siblings: SiblingDraftContext[] = [
      makeSibling({
        shopProfileId: "shop-below",
        shopName: "Below Threshold Shop",
        title: "Walnut Tray Coaster Set",
        tags: ["brass desk lamp", "bauhaus lamp"],
      }),
      makeSibling({
        shopProfileId: "shop-mid",
        shopName: "Mid Overlap Shop",
        title: "Brushed Brass Dome Lamp Table Light Modern",
        tags: ["brass desk lamp", "bauhaus lamp", "study light", "desk decor", "warm lamp", "gift"],
      }),
      makeSibling({
        shopProfileId: "shop-high",
        shopName: "High Overlap Shop",
        title: "Brushed Brass Dome Desk Lamp Warm Study Light",
        tags: [
          "brass desk lamp",
          "bauhaus lamp",
          "study light",
          "desk decor",
          "warm lamp",
          "gift",
          "office lamp",
          "reading lamp",
        ],
      }),
    ];

    const warning = evaluateSiblingOverlap(
      {
        title: "Brushed Brass Dome Desk Lamp Warm Study Light",
        tags: [
          "brass desk lamp",
          "bauhaus lamp",
          "study light",
          "desk decor",
          "warm lamp",
          "gift",
          "office lamp",
          "reading lamp",
          "extra-1",
          "extra-2",
          "extra-3",
          "extra-4",
          "extra-5",
        ],
      },
      siblings
    );

    expect(warning).not.toBeNull();
    expect(warning?.shopProfileId).toBe("shop-high");
    expect(warning?.shopName).toBe("High Overlap Shop");
    expect(warning?.titleOverlapPercent).toBe(100);
    expect(warning?.sharedTagCount).toBe(8);
    expect(warning?.triggersTitle).toBe(true);
    expect(warning?.triggersTags).toBe(true);
  });

  it("leaves evaluateListingQuality score and checks completely untouched", () => {
    const input = {
      title: "Bauhaus Brushed Brass Dome Desk Lamp, Warm Architectural Study Lighting",
      description: [
        "Bring quiet architectural warmth to your study or bedside with this brushed brass dome desk lamp.",
        "- Solid painted iron base with brushed brass-tone shade",
        "- Compact footprint suited for desks, nightstands, and reading shelves",
        "",
        "Care: Wipe gently with a dry microfiber cloth.",
      ].join("\n"),
      tags: Array.from({ length: 13 }, (_, i) => `brass lamp ${i + 1}`),
      category: "Home & Living > Lighting > Lamps > Table Lamps",
      evidenceCount: 3,
    };

    const singleShopQuality = evaluateListingQuality(input);
    const overlapWarning = evaluateSiblingOverlap(
      { title: input.title, tags: input.tags },
      [
        makeSibling({
          shopProfileId: "shop-twin",
          shopName: "Twin Shop",
          title: input.title,
          tags: input.tags,
        }),
      ]
    );
    const multiShopQuality = evaluateListingQuality(input);

    expect(overlapWarning).not.toBeNull();
    expect(multiShopQuality).toEqual(singleShopQuality);
  });
});
