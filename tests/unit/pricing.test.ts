import { describe, expect, it } from "vitest";
import {
  PRICING_ROUNDING_OPTIONS,
  applyPricingRounding,
  formatAutoPriceBadge,
  formatPricingRuleSummary,
  formatSellPriceDisplay,
  normalizePricingRounding,
  parseQuotationPrice,
  resolveExportPrice,
  resolveListingPrice,
} from "@/lib/domain/pricing";

describe("pricing domain", () => {
  it("exposes supported rounding options", () => {
    expect(PRICING_ROUNDING_OPTIONS).toEqual(["none", "99", "95", "whole"]);
  });

  describe("parseQuotationPrice", () => {
    it("parses clean positive prices with optional currency symbols and thousands commas", () => {
      expect(parseQuotationPrice("18.50")).toBe(18.5);
      expect(parseQuotationPrice("  $18.50  ")).toBe(18.5);
      expect(parseQuotationPrice("$ 18.50")).toBe(18.5);
      expect(parseQuotationPrice("€120")).toBe(120);
      expect(parseQuotationPrice("£1,250.00")).toBe(1250);
      expect(parseQuotationPrice("1,250.75")).toBe(1250.75);
    });

    it("rejects empty, range, non-positive, and non-numeric strings", () => {
      expect(parseQuotationPrice(null)).toBeNull();
      expect(parseQuotationPrice(undefined)).toBeNull();
      expect(parseQuotationPrice("")).toBeNull();
      expect(parseQuotationPrice("   ")).toBeNull();
      expect(parseQuotationPrice("18-22")).toBeNull();
      expect(parseQuotationPrice("$18 - $22")).toBeNull();
      expect(parseQuotationPrice("0")).toBeNull();
      expect(parseQuotationPrice("-5")).toBeNull();
      expect(parseQuotationPrice("TBD")).toBeNull();
      expect(parseQuotationPrice("18.50 USD")).toBeNull();
    });
  });

  describe("applyPricingRounding", () => {
    it("applies none, 99, 95, and whole rounding", () => {
      expect(applyPricingRounding(46.254, "none")).toBe(46.25);
      expect(applyPricingRounding(46.255, "none")).toBe(46.26);
      expect(applyPricingRounding(46.25, "99")).toBe(46.99);
      expect(applyPricingRounding(46.25, "95")).toBe(46.95);
      expect(applyPricingRounding(46.25, "whole")).toBe(46);
      expect(applyPricingRounding(46.6, "whole")).toBe(47);
    });
  });

  describe("resolveListingPrice", () => {
    it("prioritizes non-empty customListingPrice over auto markup", () => {
      expect(
        resolveListingPrice({
          quotationPrice: "$18.50",
          customListingPrice: " 59.00 ",
          markupMultiplier: 2.5,
          rounding: "99",
        })
      ).toEqual({
        amount: 59,
        formatted: "59.00",
        source: "custom",
      });
    });

    it("preserves non-numeric customListingPrice formatted text with null amount", () => {
      expect(
        resolveListingPrice({
          quotationPrice: "18.50",
          customListingPrice: "49.99 USD",
          markupMultiplier: 2.5,
          rounding: "99",
        })
      ).toEqual({
        amount: null,
        formatted: "49.99 USD",
        source: "custom",
      });
    });

    it("calculates auto price with multiplier and rounding", () => {
      expect(
        resolveListingPrice({
          quotationPrice: "$18.50",
          customListingPrice: null,
          markupMultiplier: 2.5,
          rounding: "99",
        })
      ).toEqual({
        amount: 46.99,
        formatted: "46.99",
        source: "auto",
      });
    });

    it("returns null when multiplier is unset or quote is unparseable/blank", () => {
      expect(
        resolveListingPrice({
          quotationPrice: "$18.50",
          customListingPrice: null,
          markupMultiplier: null,
          rounding: "99",
        })
      ).toBeNull();

      expect(
        resolveListingPrice({
          quotationPrice: "18-22",
          customListingPrice: "",
          markupMultiplier: 2.5,
          rounding: "99",
        })
      ).toBeNull();

      expect(
        resolveListingPrice({
          quotationPrice: "",
          customListingPrice: null,
          markupMultiplier: 2.5,
          rounding: "none",
        })
      ).toBeNull();
    });
  });

  describe("resolveExportPrice", () => {
    it("returns resolved formatted price when available", () => {
      expect(
        resolveExportPrice({
          quotationPrice: "$18.50",
          customListingPrice: null,
          markupMultiplier: 2.5,
          rounding: "99",
        })
      ).toBe("46.99");
    });

    it("falls back to trimmed quotationPrice only when markupMultiplier is unset", () => {
      expect(
        resolveExportPrice({
          quotationPrice: " $18.50 ",
          customListingPrice: null,
          markupMultiplier: null,
          rounding: "none",
        })
      ).toBe("$18.50");

      expect(
        resolveExportPrice({
          quotationPrice: null,
          customListingPrice: null,
          markupMultiplier: null,
          rounding: "none",
        })
      ).toBe("");

      expect(
        resolveExportPrice({
          quotationPrice: "18-22",
          customListingPrice: null,
          markupMultiplier: null,
          rounding: "none",
        })
      ).toBe("");

      expect(
        resolveExportPrice({
          quotationPrice: "TBD",
          customListingPrice: null,
          markupMultiplier: null,
          rounding: "none",
        })
      ).toBe("");
    });

    it("returns blank when markupMultiplier is set but quote is blank or unparseable", () => {
      expect(
        resolveExportPrice({
          quotationPrice: "18-22",
          customListingPrice: null,
          markupMultiplier: 2.5,
          rounding: "99",
        })
      ).toBe("");

      expect(
        resolveExportPrice({
          quotationPrice: "",
          customListingPrice: null,
          markupMultiplier: 2.5,
          rounding: "99",
        })
      ).toBe("");
    });
  });

  describe("formatPricingRuleSummary", () => {
    it("formats active multiplier and rounding summary or returns null when unset", () => {
      expect(formatPricingRuleSummary(null, "99")).toBeNull();
      expect(formatPricingRuleSummary(0, "99")).toBeNull();
      expect(formatPricingRuleSummary(2.5, "none")).toBe("2.5x");
      expect(formatPricingRuleSummary(2.5, "99")).toBe("2.5x (.99)");
      expect(formatPricingRuleSummary(2.5, "95")).toBe("2.5x (.95)");
      expect(formatPricingRuleSummary(2, "whole")).toBe("2x (whole)");
    });
  });

  describe("normalizePricingRounding", () => {
    it("keeps valid rounding options and falls back to none otherwise", () => {
      expect(normalizePricingRounding("99")).toBe("99");
      expect(normalizePricingRounding("95")).toBe("95");
      expect(normalizePricingRounding("whole")).toBe("whole");
      expect(normalizePricingRounding("none")).toBe("none");
      expect(normalizePricingRounding("invalid")).toBe("none");
      expect(normalizePricingRounding(null)).toBe("none");
      expect(normalizePricingRounding(undefined)).toBe("none");
    });
  });

  describe("formatSellPriceDisplay & formatAutoPriceBadge", () => {
    it("prefixes $ unless already starting with $, €, or £", () => {
      expect(formatSellPriceDisplay("46.99")).toBe("$46.99");
      expect(formatSellPriceDisplay("$46.99")).toBe("$46.99");
      expect(formatSellPriceDisplay("€46.99")).toBe("€46.99");
      expect(formatSellPriceDisplay("£46.99")).toBe("£46.99");
    });

    it("formats multiplier auto badge with fallback", () => {
      expect(formatAutoPriceBadge(2.5)).toBe("2.5x Auto");
      expect(formatAutoPriceBadge(3)).toBe("3x Auto");
      expect(formatAutoPriceBadge(null)).toBe("Auto");
      expect(formatAutoPriceBadge(0)).toBe("Auto");
    });
  });
});
