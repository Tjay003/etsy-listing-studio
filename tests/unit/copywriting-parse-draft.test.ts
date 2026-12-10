import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDraftJson, sanitizeCloudListingDraft } from "@/services/copywriting-service";
import { callGeminiVisionText, callOpenAiVisionText } from "@/services/cloud-vision-client";
import { validateCopywritingDraft } from "@/lib/domain/contracts";

describe("parseDraftJson", () => {
  it("preserves a valid nested listing draft unchanged", () => {
    const input = {
      listing: {
        title: "Brass Desk Lamp With Warm Linen Shade",
        description: "A warm architectural desk lamp for cozy reading corners.",
        tags: ["brass desk lamp", "linen shade lamp"],
        category: "Home & Living > Lighting > Lamps",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const parsed = parseDraftJson(JSON.stringify(input));
    expect(parsed.listing).toEqual(input.listing);
    expect(validateCopywritingDraft(parsed).filter((i) => i.severity === "blocking")).toEqual([]);
  });

  it("normalizes omitted listing.price (undefined) to null so validation passes", () => {
    const input = {
      listing: {
        title: "Brass Desk Lamp With Warm Linen Shade",
        description: "A warm architectural desk lamp for cozy reading corners.",
        tags: ["brass desk lamp"],
        category: "Home & Living > Lighting > Lamps",
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const parsed = parseDraftJson(JSON.stringify(input));
    expect(parsed.listing.price).toBeNull();
    expect(validateCopywritingDraft(parsed).filter((i) => i.severity === "blocking")).toEqual([]);
  });

  it("keeps explicit non-null listing.price so manual pricing guardrail still fails validation", () => {
    const input = {
      listing: {
        title: "Brass Desk Lamp With Warm Linen Shade",
        description: "A warm architectural desk lamp for cozy reading corners.",
        tags: ["brass desk lamp"],
        category: "Home & Living > Lighting > Lamps",
        price: 45,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const parsed = parseDraftJson(JSON.stringify(input));
    expect(parsed.listing.price).toBe(45);
    const blocking = validateCopywritingDraft(parsed).filter((i) => i.severity === "blocking");
    expect(blocking.map((i) => i.code)).toContain("price_must_be_manual");
  });

  it("hoists root-level tags, category, and price into listing when the model places them at root", () => {
    const input = {
      listing: {
        title: "Hidden Extendable Round Coffee Table with Metal Frame",
        description: "Compact folding round coffee table with metal frame and storage.",
      },
      tags: ["round side table", "metal frame table", "folding side table"],
      category: "Home & Living > Furniture > Tables",
      price: null,
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const parsed = parseDraftJson(JSON.stringify(input));
    expect(parsed.listing.tags).toEqual(input.tags);
    expect(parsed.listing.category).toBe(input.category);
    expect(parsed.listing.price).toBeNull();
    expect(validateCopywritingDraft(parsed).filter((i) => i.severity === "blocking")).toEqual([]);
  });

  it("strips markdown json code fences if returned by a provider", () => {
    const input = {
      listing: {
        title: "Brass Desk Lamp",
        description: "Warm lighting for study desks.",
        tags: ["brass desk lamp"],
        category: "Home & Living > Lighting > Lamps",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    };

    const fenced = "```json\n" + JSON.stringify(input) + "\n```";
    const parsed = parseDraftJson(fenced);
    expect(parsed.listing.title).toBe("Brass Desk Lamp");
  });
});

describe("callGeminiVisionText", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("forwards responseSchema inside generationConfig when provided", async () => {
    const schema = {
      type: "OBJECT",
      properties: { listing: { type: "OBJECT" } },
      required: ["listing"],
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    await callGeminiVisionText("test-key", {
      prompt: "hello",
      images: [],
      temperature: 0.2,
      responseSchema: schema,
      signal: AbortSignal.timeout(5000),
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(body.generationConfig.responseSchema).toEqual(schema);
    expect(body.generationConfig.responseMimeType).toBe("application/json");
  });
});

describe("callOpenAiVisionText", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses json_schema strict mode when openAiJsonSchema is provided and json_object otherwise", async () => {
    const schema = {
      type: "object",
      additionalProperties: false,
      properties: { ok: { type: "boolean" } },
      required: ["ok"],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"ok":true}' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"ok":true}' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    await callOpenAiVisionText("test-key", {
      prompt: "hello",
      images: [],
      temperature: 0.2,
      openAiJsonSchema: { name: "test_schema", schema },
      signal: AbortSignal.timeout(5000),
    });

    await callOpenAiVisionText("test-key", {
      prompt: "hello",
      images: [],
      temperature: 0.2,
      signal: AbortSignal.timeout(5000),
    });

    const firstBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(firstBody.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "test_schema", strict: true, schema },
    });

    const secondBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body));
    expect(secondBody.response_format).toEqual({ type: "json_object" });
  });
});

describe("sanitizeCloudListingDraft", () => {
  it("trims over-20-char tags at word boundaries, deduplicates case-insensitively, and caps at 13", () => {
    const draft = sanitizeCloudListingDraft({
      listing: {
        title: "Bauhaus Designer Modern Minimalist Stainless Steel Desk Chair",
        description: "Minimalist stainless steel chair with ergonomic backrest.",
        tags: [
          "stainless steel chair",
          "Stainless Steel",
          "bauhaus desk chair",
          "modern chair",
          "home office",
          "minimalist",
          "ergonomic",
          "accent chair",
          "metal chair",
          "studio seat",
          "retro chair",
          "dining chair",
          "reading nook",
          "sleek chair",
          "extra tag 15",
        ],
        category: "Home & Living > Furniture > Chairs",
        price: null,
      },
      evidence: [],
      inspected_images: [],
      conflicts: [],
      omitted_fields: [],
      warnings: [],
    });

    expect(draft.listing.tags.length).toBe(13);
    expect(draft.listing.tags[0]).toBe("stainless steel");
    expect(draft.listing.tags.every((t) => t.length <= 20)).toBe(true);
    expect(validateCopywritingDraft(draft).filter((i) => i.severity === "blocking")).toEqual([]);
  });
});
