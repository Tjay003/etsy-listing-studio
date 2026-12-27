export const PRICING_ROUNDING_OPTIONS = ["none", "99", "95", "whole"] as const;

export type PricingRounding = (typeof PRICING_ROUNDING_OPTIONS)[number];

export function normalizePricingRounding(
  raw: string | null | undefined
): PricingRounding {
  return PRICING_ROUNDING_OPTIONS.includes(raw as PricingRounding)
    ? (raw as PricingRounding)
    : "none";
}

export function formatSellPriceDisplay(formatted: string): string {
  return /^[$€£]/.test(formatted) ? formatted : `$${formatted}`;
}

export function formatAutoPriceBadge(
  multiplier: number | null | undefined
): string {
  if (multiplier == null || !Number.isFinite(multiplier) || multiplier <= 0) {
    return "Auto";
  }
  return `${Number(multiplier.toFixed(2))}x Auto`;
}

export interface ResolveListingPriceInput {
  quotationPrice?: string | null;
  customListingPrice?: string | null;
  markupMultiplier?: number | null;
  rounding?: PricingRounding | null;
}

export interface ResolvedListingPrice {
  amount: number | null;
  formatted: string;
  source: "custom" | "auto";
}

const CLEAN_PRICE_PATTERN = /^(?:[$€£]\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;

export function parseQuotationPrice(raw: string | null | undefined): number | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed || !CLEAN_PRICE_PATTERN.test(trimmed)) return null;

  const numeric = Number(trimmed.replace(/^[$€£]\s*/, "").replace(/,/g, ""));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric;
}

export function applyPricingRounding(raw: number, rounding: PricingRounding): number {
  switch (rounding) {
    case "99":
      return Number((Math.floor(raw) + 0.99).toFixed(2));
    case "95":
      return Number((Math.floor(raw) + 0.95).toFixed(2));
    case "whole":
      return Math.round(raw);
    case "none":
    default:
      return Math.round(raw * 100) / 100;
  }
}

export function resolveListingPrice(
  input: ResolveListingPriceInput
): ResolvedListingPrice | null {
  const custom = input.customListingPrice?.trim() ?? "";
  if (custom) {
    return {
      amount: parseQuotationPrice(custom),
      formatted: custom,
      source: "custom",
    };
  }

  const multiplier = input.markupMultiplier;
  if (multiplier == null || !Number.isFinite(multiplier) || multiplier <= 0) {
    return null;
  }

  const quote = parseQuotationPrice(input.quotationPrice);
  if (quote === null) return null;

  const rounded = applyPricingRounding(quote * multiplier, input.rounding ?? "none");
  return {
    amount: rounded,
    formatted: rounded.toFixed(2),
    source: "auto",
  };
}

export function resolveExportPrice(input: ResolveListingPriceInput): string {
  const resolved = resolveListingPrice(input);
  if (resolved) return resolved.formatted;
  if (
    input.markupMultiplier == null &&
    parseQuotationPrice(input.quotationPrice) !== null
  ) {
    return input.quotationPrice!.trim();
  }
  return "";
}

const ROUNDING_LABELS: Record<PricingRounding, string> = {
  none: "",
  "99": " (.99)",
  "95": " (.95)",
  whole: " (whole)",
};

export function formatPricingRuleSummary(
  multiplier: number | null | undefined,
  rounding?: PricingRounding | null
): string | null {
  if (multiplier == null || !Number.isFinite(multiplier) || multiplier <= 0) {
    return null;
  }
  const suffix = ROUNDING_LABELS[rounding ?? "none"] ?? "";
  return `${Number(multiplier.toFixed(2))}x${suffix}`;
}
