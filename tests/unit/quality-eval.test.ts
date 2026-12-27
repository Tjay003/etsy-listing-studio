import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateListingQuality } from "@/lib/copywriting/quality-eval";
import { auditAndPolishListingDraft } from "@/services/copywriting-service";
import { setCreditSettlementDbForTesting } from "@/services/credit-wallet-service";
import type { Db } from "@/services/errors";

describe("evaluateListingQuality (Layer 1)", () => {
  it("scores 100 (High-Ticket Ready) for a clean 13-tag listing with evidence and policy footer", () => {
    const report = evaluateListingQuality({
      title: "Bauhaus Brushed Brass Dome Desk Lamp, Warm Architectural Study Lighting",
      description: [
        "Bring quiet architectural warmth to your study or bedside with this brushed brass dome desk lamp.",
        "- Solid painted iron base with brushed brass-tone shade",
        "- Compact footprint suited for desks, nightstands, and reading shelves",
        "",
        "Care: Wipe gently with a dry microfiber cloth.",
        "Shipping & Care: Carefully packed with protective foam inserts.",
      ].join("\n"),
      tags: [
        "brass desk lamp",
        "bauhaus table lamp",
        "modern study light",
        "warm bedside lamp",
        "architectural lamp",
        "mushroom dome lamp",
        "mid century lamp",
        "office desk decor",
        "reading nook lamp",
        "minimalist lighting",
        "metal table lamp",
        "housewarming gift",
        "vintage desk light",
      ],
      category: "Home & Living > Lighting > Lamps > Table Lamps",
      evidenceCount: 3,
      policyFooter: "Shipping & Care: Carefully packed with protective foam inserts.",
      requirePolicyFooter: true,
    });

    expect(report.score).toBe(100);
    expect(report.grade).toBe("High-Ticket Ready");
    expect(report.checks.every((c) => c.passed)).toBe(true);
  });

  it("flags AI clichés, single-word tags, and missing required footer", () => {
    const report = evaluateListingQuality({
      title: "LAMP | MUST-HAVE | LUXURY | DECOR",
      description:
        "Elevate your space with this timeless elegance must-have stunning piece.",
      tags: ["lamp", "decor", "gift"],
      category: "Home & Living > Lighting",
      evidenceCount: 0,
      policyFooter: "Shipping & Care: Carefully packed with protective foam inserts.",
      requirePolicyFooter: true,
    });

    expect(report.score).toBeLessThan(65);
    expect(report.grade).toBe("Needs Polish");
    const failedIds = report.checks.filter((c) => !c.passed).map((c) => c.id);
    expect(failedIds).toContain("tag_slots");
    expect(failedIds).toContain("multi_word_tags");
    expect(failedIds).toContain("zero_ai_cliches");
    expect(failedIds).toContain("buyer_clarity_footer");
  });

  it("does not count tags Etsy would reject in the 13 tag slots", () => {
    const goodTags = Array.from({ length: 12 }, (_, i) => `brass lamp ${i + 1}`);
    const check = (tags: string[]) =>
      evaluateListingQuality({ title: "Brass Lamp", description: "A lamp.", tags, category: "Lamps" }).checks.find(
        (c) => c.id === "tag_slots",
      );

    expect(check([...goodTags, "mom's desk lamp"])?.passed).toBe(true);
    expect(check([...goodTags, "lamp & shade"])?.passed).toBe(false);
    expect(check([...goodTags, "-desk lamp"])?.passed).toBe(false);
  });

  it("flags repeated content words and filler openers in title_seo", () => {
    const repeated = evaluateListingQuality({
      title: "Brass Lamp Desk Lamp Study Lamp for Office",
      description: "Solid brass lamp for desk reading.\nCare: Wipe dry.",
      tags: Array.from({ length: 13 }, (_, i) => `study lamp ${i + 1}`),
      category: "Home & Living > Lighting > Lamps",
      evidenceCount: 2,
    });
    expect(repeated.checks.find((c) => c.id === "title_seo")?.passed).toBe(false);
    expect(repeated.checks.find((c) => c.id === "title_seo")?.detail).toMatch(/repeated/i);

    const filler = evaluateListingQuality({
      title: "Gift for Her, Brushed Brass Architectural Desk Lamp",
      description: "Brushed brass architectural desk lamp.\nCare: Wipe dry.",
      tags: Array.from({ length: 13 }, (_, i) => `study lamp ${i + 1}`),
      category: "Home & Living > Lighting > Lamps",
      evidenceCount: 2,
    });
    expect(filler.checks.find((c) => c.id === "title_seo")?.passed).toBe(false);
  });

  it("checks Google/Pinterest 160-char search snippet opener", () => {
    const fluff = evaluateListingQuality({
      title: "Brushed Brass Dome Desk Lamp, Architectural Study Light",
      description: "Welcome to our shop! We love crafting warm lighting for your home.\nCare: Wipe dry.",
      tags: Array.from({ length: 13 }, (_, i) => `study lamp ${i + 1}`),
      category: "Home & Living > Lighting > Lamps",
      evidenceCount: 2,
    });
    expect(fluff.checks.find((c) => c.id === "search_snippet_opener")?.passed).toBe(false);

    const clean = evaluateListingQuality({
      title: "Brushed Brass Dome Desk Lamp, Architectural Study Light",
      description: "Brushed brass dome desk lamp with warm architectural glow for study tables.\nCare: Wipe dry.",
      tags: Array.from({ length: 13 }, (_, i) => `study lamp ${i + 1}`),
      category: "Home & Living > Lighting > Lamps",
      evidenceCount: 2,
    });
    expect(clean.checks.find((c) => c.id === "search_snippet_opener")?.passed).toBe(true);
  });

  it("scores category_depth (3+ levels pass, 2 levels partial, <2 levels fail)", () => {
    const base = {
      title: "Brushed Brass Dome Desk Lamp, Architectural Study Light",
      description: "Brushed brass dome desk lamp for study tables.\nCare: Wipe dry.",
      tags: Array.from({ length: 13 }, (_, i) => `study lamp ${i + 1}`),
      evidenceCount: 2,
    };

    const deep = evaluateListingQuality({ ...base, category: "Home & Living > Lighting > Lamps > Table Lamps" });
    expect(deep.checks.find((c) => c.id === "category_depth")).toMatchObject({ passed: true, points: 10, maxPoints: 10 });

    const two = evaluateListingQuality({ ...base, category: "Home & Living > Lighting" });
    expect(two.checks.find((c) => c.id === "category_depth")).toMatchObject({ passed: false, points: 5, maxPoints: 10 });

    const one = evaluateListingQuality({ ...base, category: "Home & Living" });
    expect(one.checks.find((c) => c.id === "category_depth")).toMatchObject({ passed: false, points: 0, maxPoints: 10 });
  });

  it("flags tags that duplicate exact category path segments", () => {
    const tags = [
      ...Array.from({ length: 12 }, (_, i) => `bauhaus lamp ${i + 1}`),
      "table lamps",
    ];
    const report = evaluateListingQuality({
      title: "Brushed Brass Dome Desk Lamp, Architectural Study Light",
      description: "Brushed brass dome desk lamp for study tables.\nCare: Wipe dry.",
      tags,
      category: "Home & Living > Lighting > Lamps > Table Lamps",
      evidenceCount: 2,
    });
    const multi = report.checks.find((c) => c.id === "multi_word_tags");
    expect(multi?.passed).toBe(false);
    expect(multi?.detail).toMatch(/table lamps/i);
  });
});

describe("auditAndPolishListingDraft (Layer 2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setCreditSettlementDbForTesting(null);
  });

  it("grades a draft via LLM Judge, saves polished v2 when score < 85, and settles credits", async () => {
    const insertedDrafts: any[] = [];
    const ledger: any[] = [];

    const mockDb = {
      from(table: string) {
        if (table === "listing_drafts") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: "draft-1",
                        product_id: "prod-1",
                        workspace_id: "ws-1",
                        version: 1,
                        title: "Brass Lamp",
                        description: "Elevate your space with this lamp.",
                        tags: ["brass lamp"],
                        category: "Home & Living > Lighting > Lamps",
                        evidence: [{ id: "e1", field: "material", value: "Brass", kind: "supplier_fact", source_path: "specs", excerpt: "Brass" }],
                        inspected_images: [],
                        conflicts: [],
                        omitted_fields: [],
                        warnings: [],
                        validation_issues: [],
                        review_status: "needs_review",
                        review_note: "",
                      },
                      error: null,
                    }),
                  }),
                  order: () => ({
                    limit: async () => ({ data: [{ version: 1 }], error: null }),
                  }),
                }),
              }),
            }),
            insert: (row: any) => ({
              select: () => ({
                single: async () => {
                  const saved = { id: "draft-2", created_at: new Date().toISOString(), ...row };
                  insertedDrafts.push(saved);
                  return { data: saved, error: null };
                },
              }),
            }),
          };
        }
        if (table === "source_products") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "prod-1",
                      title: "Brass Desk Lamp",
                      specs: { Material: "Brass" },
                      description_text: "Solid brass lamp.",
                      shop_profile_id: null,
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "credit_ledger") {
          return {
            insert: async (row: any) => {
              ledger.push(row);
              return { error: null };
            },
          };
        }
        return {};
      },
      rpc: async (fn: string) => {
        if (fn === "reserve_credits") {
          return { data: "res-1", error: null };
        }
        if (fn === "settle_reservation") {
          ledger.push({ settled: true });
          return {
            data: [
              {
                actual_deducted: 2,
                clamped: false,
                monthly_credits_remaining: 0,
                topup_credits_balance: 98,
              },
            ],
            error: null,
          };
        }
        return { data: { ok: true }, error: null };
      },
    } as unknown as Db;

    setCreditSettlementDbForTesting(mockDb);
    process.env.GEMINI_API_KEY = "test-key";

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      score: 62,
                      faithfulness: 90,
                      highTicketTone: 55,
                      seoAndClarity: 50,
                      findings: ["Contains AI cliché 'elevate your space'", "Only 1 tag"],
                      needsPolish: true,
                      polishedListing: {
                        title: "Brushed Brass Desk Lamp, Warm Architectural Study Lighting",
                        description:
                          "Crafted in solid brushed brass for warm, focused study lighting.\n\n- Solid brass shade and weighted base\n- Care: Wipe with a dry cloth.",
                        tags: ["brass desk lamp", "architectural lamp"],
                        category: "Home & Living > Lighting > Lamps",
                        price: null,
                      },
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 250 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const res = await auditAndPolishListingDraft(mockDb, "ws-1", "prod-1", "draft-1");
    expect(res.audit.score).toBe(62);
    expect(res.audit.polished).toBe(true);
    expect(res.draft?.version).toBe(2);
    expect(insertedDrafts).toHaveLength(1);
    expect(res.creditsDeducted).toBe(2);
    expect(ledger).toHaveLength(1);
  });
});
