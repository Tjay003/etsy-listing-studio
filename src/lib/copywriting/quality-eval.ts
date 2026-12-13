import { hasValidEtsyTagCharacters } from "@/lib/domain/contracts";

export interface QualityCheckResult {
  id:
    | "tag_slots"
    | "multi_word_tags"
    | "title_seo"
    | "zero_ai_cliches"
    | "evidence_and_depth"
    | "buyer_clarity_footer";
  label: string;
  passed: boolean;
  points: number;
  maxPoints: number;
  detail: string;
}

export interface ListingQualityReport {
  score: number;
  grade: "High-Ticket Ready" | "Solid" | "Needs Polish";
  checks: QualityCheckResult[];
}

export interface EvaluateListingQualityInput {
  title: string;
  description: string;
  tags: string[];
  category: string;
  evidenceCount?: number;
  policyFooter?: string | null;
  requirePolicyFooter?: boolean;
}

const AI_CLICHE_PHRASES = [
  "elevate your space",
  "timeless elegance",
  "game-changer",
  "must-have",
  "perfect addition",
  "stunning piece",
  "transform your home",
  "unparalleled",
  "exquisite craftsmanship",
  "look no further",
] as const;

const BUYER_CLARITY_PATTERN =
  /\b(care|clean|wipe|shipping|packed|assembly|dimensions|size|included|in the box|voltage|warranty)\b/i;

/**
 * Computes a deterministic 0-100 high-ticket listing quality scorecard (0 credits)
 * covering Etsy SEO tag utilization, title readability, AI-cliché avoidance,
 * evidence depth, and buyer clarity / shop policy footer compliance.
 */
export function evaluateListingQuality(
  input: EvaluateListingQualityInput
): ListingQualityReport {
  const title = (input.title ?? "").trim();
  const description = (input.description ?? "").trim();
  const cleanTags = (input.tags ?? [])
    .map((t) => String(t).trim())
    .filter((t) => t.length > 0 && t.length <= 20 && hasValidEtsyTagCharacters(t));
  const evidenceCount = input.evidenceCount ?? 0;

  // 1. Tag slots (20 pts)
  const tagSlotPoints =
    cleanTags.length === 13 ? 20 : cleanTags.length >= 10 ? 12 : 0;
  const tagSlotsCheck: QualityCheckResult = {
    id: "tag_slots",
    label: "13/13 Etsy Tag Slots",
    passed: cleanTags.length === 13,
    points: tagSlotPoints,
    maxPoints: 20,
    detail:
      cleanTags.length === 13
        ? "All 13 tag slots used (<=20 chars each, Etsy-allowed characters)."
        : `${cleanTags.length}/13 valid tags — fill all 13 slots for maximum Etsy search reach.`,
  };

  // 2. Multi-word buyer phrase tags (20 pts)
  const multiWordCount = cleanTags.filter(
    (t) => t.split(/\s+/).filter(Boolean).length >= 2
  ).length;
  const multiWordRatio =
    cleanTags.length > 0 ? multiWordCount / cleanTags.length : 0;
  const multiWordPassed = cleanTags.length > 0 && multiWordRatio >= 0.8;
  const multiWordCheck: QualityCheckResult = {
    id: "multi_word_tags",
    label: "Multi-Word Buyer Tags",
    passed: multiWordPassed,
    points: multiWordPassed ? 20 : multiWordRatio >= 0.5 ? 10 : 0,
    maxPoints: 20,
    detail:
      cleanTags.length === 0
        ? "No tags yet."
        : `${multiWordCount}/${cleanTags.length} tags are 2+ word phrases (target >=80%).`,
  };

  // 3. Title SEO & readability (15 pts)
  const titleWords = title.match(/[A-Za-z0-9]+/g)?.length ?? 0;
  const hasSpamSeparators = /\||\/\/\//.test(title);
  const isAllCaps = title.length > 8 && title === title.toUpperCase();
  const titleSeoPassed =
    title.length >= 40 &&
    title.length <= 140 &&
    titleWords <= 15 &&
    !hasSpamSeparators &&
    !isAllCaps;
  const titleIssues: string[] = [];
  if (title.length < 40) titleIssues.push("too short (<40 chars)");
  if (title.length > 140) titleIssues.push("over 140 chars");
  if (titleWords > 15) titleIssues.push(`${titleWords} words (>15)`);
  if (hasSpamSeparators) titleIssues.push("contains pipe/slash separators");
  if (isAllCaps) titleIssues.push("all caps");
  const titleSeoCheck: QualityCheckResult = {
    id: "title_seo",
    label: "Front-Loaded Clean Title",
    passed: titleSeoPassed,
    points: titleSeoPassed ? 15 : 0,
    maxPoints: 15,
    detail: titleSeoPassed
      ? `${title.length} chars, ${titleWords} words — scannable & natural.`
      : `Title needs cleanup: ${titleIssues.join(", ")}.`,
  };

  // 4. Zero AI / dropship clichés (20 pts)
  const combinedLower = `${title}\n${description}`.toLowerCase();
  const matchedCliches = AI_CLICHE_PHRASES.filter((phrase) =>
    combinedLower.includes(phrase)
  );
  const clichesPassed = matchedCliches.length === 0;
  const clichesCheck: QualityCheckResult = {
    id: "zero_ai_cliches",
    label: "Zero Generic AI Clichés",
    passed: clichesPassed,
    points: clichesPassed ? 20 : 0,
    maxPoints: 20,
    detail: clichesPassed
      ? "Clean, grounded editorial tone without generic hype."
      : `Remove generic phrasing: ${matchedCliches.map((c) => `"${c}"`).join(", ")}.`,
  };

  // 5. Evidence & scannable depth (15 pts)
  const hasStructure = description.includes("\n");
  const depthPassed =
    evidenceCount >= 2 && description.length >= 220 && hasStructure;
  const depthCheck: QualityCheckResult = {
    id: "evidence_and_depth",
    label: "Evidence & Scannable Depth",
    passed: depthPassed,
    points: depthPassed ? 15 : description.length >= 160 && hasStructure ? 8 : 0,
    maxPoints: 15,
    detail: depthPassed
      ? `${evidenceCount} evidence facts, ${description.length} chars with structured breaks.`
      : `Needs >=2 evidence facts (${evidenceCount}), >=220 chars (${description.length}), and line breaks.`,
  };

  // 6. Buyer clarity & shop policy footer (10 pts)
  const footer = (input.policyFooter ?? "").trim();
  let clarityPassed = false;
  let clarityDetail = "";
  if (input.requirePolicyFooter && footer) {
    const normalize = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
    const snippet = normalize(footer).slice(0, 48);
    clarityPassed = snippet.length > 0 && normalize(description).includes(snippet);
    clarityDetail = clarityPassed
      ? "Required shop policy footer is included."
      : "Missing required shop policy footer at end of description.";
  } else {
    clarityPassed = BUYER_CLARITY_PATTERN.test(description);
    clarityDetail = clarityPassed
      ? "Includes practical buyer details (care, shipping, assembly, or dimensions)."
      : "Add practical buyer reassurance (dimensions, care, assembly, or what's included).";
  }
  const clarityCheck: QualityCheckResult = {
    id: "buyer_clarity_footer",
    label: "Buyer Clarity & Policy Footer",
    passed: clarityPassed,
    points: clarityPassed ? 10 : 0,
    maxPoints: 10,
    detail: clarityDetail,
  };

  const checks: QualityCheckResult[] = [
    tagSlotsCheck,
    multiWordCheck,
    titleSeoCheck,
    clichesCheck,
    depthCheck,
    clarityCheck,
  ];
  const score = checks.reduce((sum, c) => sum + c.points, 0);
  const grade: ListingQualityReport["grade"] =
    score >= 85 ? "High-Ticket Ready" : score >= 65 ? "Solid" : "Needs Polish";

  return { score, grade, checks };
}
