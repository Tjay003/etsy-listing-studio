import { hasValidEtsyTagCharacters } from "@/lib/domain/contracts";

export interface QualityCheckResult {
  id:
    | "tag_slots"
    | "multi_word_tags"
    | "title_seo"
    | "search_snippet_opener"
    | "category_depth"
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

const TITLE_STOPWORDS = new Set([
  "for",
  "and",
  "the",
  "with",
  "in",
  "of",
  "to",
  "on",
  "by",
  "at",
  "from",
  "or",
]);

const TITLE_FILLER_OPENER =
  /^(gift for|best |stunning |perfect |must[- ]have |on sale )/i;

const DESCRIPTION_FLUFF_OPENER =
  /^(welcome to|thank you for|thanks for visiting|hi there)/i;

function normalizeSeoToken(raw: string): string {
  const lower = raw.toLowerCase().trim();
  if (lower.length > 3 && lower.endsWith("s") && !lower.endsWith("ss")) {
    return lower.slice(0, -1);
  }
  return lower;
}

function contentWords(text: string): string[] {
  return (text.match(/[A-Za-z0-9]+/g) ?? [])
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 3 && !TITLE_STOPWORDS.has(w));
}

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

  // 1. Tag slots (15 pts)
  const tagSlotPoints =
    cleanTags.length === 13 ? 15 : cleanTags.length >= 10 ? 9 : 0;
  const tagSlotsCheck: QualityCheckResult = {
    id: "tag_slots",
    label: "13/13 Etsy Tag Slots",
    passed: cleanTags.length === 13,
    points: tagSlotPoints,
    maxPoints: 15,
    detail:
      cleanTags.length === 13
        ? "All 13 tag slots used (<=20 chars each, Etsy-allowed characters)."
        : `${cleanTags.length}/13 valid tags — fill all 13 slots for maximum Etsy search reach.`,
  };

  // 2. Multi-word buyer phrase tags & category deduplication (15 pts)
  const categorySegments = (input.category ?? "")
    .split(">")
    .map((s) => s.trim())
    .filter(Boolean);
  const normalizedCategorySet = new Set(
    categorySegments.map((s) =>
      s
        .split(/\s+/)
        .map(normalizeSeoToken)
        .join(" ")
    )
  );
  const duplicateCategoryTags = cleanTags.filter((t) =>
    normalizedCategorySet.has(
      t
        .split(/\s+/)
        .map(normalizeSeoToken)
        .join(" ")
    )
  );
  const multiWordCount = cleanTags.filter(
    (t) => t.split(/\s+/).filter(Boolean).length >= 2
  ).length;
  const multiWordRatio =
    cleanTags.length > 0 ? multiWordCount / cleanTags.length : 0;
  const multiWordPassed =
    cleanTags.length > 0 &&
    multiWordRatio >= 0.8 &&
    duplicateCategoryTags.length === 0;
  const multiWordCheck: QualityCheckResult = {
    id: "multi_word_tags",
    label: "Multi-Word Non-Duplicate Tags",
    passed: multiWordPassed,
    points: multiWordPassed
      ? 15
      : multiWordRatio >= 0.5 && duplicateCategoryTags.length === 0
        ? 8
        : 0,
    maxPoints: 15,
    detail:
      cleanTags.length === 0
        ? "No tags yet."
        : duplicateCategoryTags.length > 0
          ? `Tags duplicate category segment(s): ${duplicateCategoryTags.join(", ")}.`
          : `${multiWordCount}/${cleanTags.length} tags are 2+ word phrases (target >=80%).`,
  };

  // 3. Title SEO & readability (15 pts)
  const titleWords = title.match(/[A-Za-z0-9]+/g)?.length ?? 0;
  const hasSpamSeparators = /\||\/\/\//.test(title);
  const isAllCaps = title.length > 8 && title === title.toUpperCase();
  const titleContentCounts = new Map<string, number>();
  for (const w of contentWords(title)) {
    const norm = normalizeSeoToken(w);
    titleContentCounts.set(norm, (titleContentCounts.get(norm) ?? 0) + 1);
  }
  const repeatedTitleWords = Array.from(titleContentCounts.entries())
    .filter(([, count]) => count >= 2)
    .map(([word]) => word);
  const hasFillerOpener = TITLE_FILLER_OPENER.test(title);
  const titleSeoPassed =
    title.length >= 40 &&
    title.length <= 140 &&
    titleWords <= 15 &&
    !hasSpamSeparators &&
    !isAllCaps &&
    repeatedTitleWords.length === 0 &&
    !hasFillerOpener;
  const titleIssues: string[] = [];
  if (title.length < 40) titleIssues.push("too short (<40 chars)");
  if (title.length > 140) titleIssues.push("over 140 chars");
  if (titleWords > 15) titleIssues.push(`${titleWords} words (>15)`);
  if (hasSpamSeparators) titleIssues.push("contains pipe/slash separators");
  if (isAllCaps) titleIssues.push("all caps");
  if (repeatedTitleWords.length > 0) {
    titleIssues.push(`repeated word(s): ${repeatedTitleWords.join(", ")}`);
  }
  if (hasFillerOpener) titleIssues.push("starts with filler phrase");
  const titleSeoCheck: QualityCheckResult = {
    id: "title_seo",
    label: "Front-Loaded Clean Title",
    passed: titleSeoPassed,
    points: titleSeoPassed ? 15 : 0,
    maxPoints: 15,
    detail: titleSeoPassed
      ? `${title.length} chars, ${titleWords} words — scannable, unique, front-loaded.`
      : `Title needs cleanup: ${titleIssues.join(", ")}.`,
  };

  // 4. Google & Pinterest 160-char search snippet opener (10 pts)
  const descOpener = description.slice(0, 160);
  const hasFluffOpener = DESCRIPTION_FLUFF_OPENER.test(descOpener);
  const leadTitleTokens = Array.from(
    new Set(contentWords(title.slice(0, 55)).map(normalizeSeoToken))
  );
  const openerTokens = new Set(contentWords(descOpener).map(normalizeSeoToken));
  const matchedLeadTokens = leadTitleTokens.filter((t) => openerTokens.has(t));
  const requiredLeadMatches = Math.min(2, leadTitleTokens.length);
  const snippetPassed =
    !hasFluffOpener &&
    leadTitleTokens.length > 0 &&
    matchedLeadTokens.length >= requiredLeadMatches;
  const searchSnippetCheck: QualityCheckResult = {
    id: "search_snippet_opener",
    label: "Google & Pinterest 160-Char Opener",
    passed: snippetPassed,
    points: snippetPassed ? 10 : 0,
    maxPoints: 10,
    detail: snippetPassed
      ? "First 160 chars clearly echo core title nouns for Google & Pinterest."
      : hasFluffOpener
        ? "Remove shop greeting fluff from the first 160 chars; lead with the product."
        : "Echo core product nouns from the first 55 title chars in the first 160 chars of description.",
  };

  // 5. Category taxonomy depth (10 pts)
  const depthCount = categorySegments.length;
  const categoryDepthPassed = depthCount >= 3;
  const categoryDepthCheck: QualityCheckResult = {
    id: "category_depth",
    label: "Deep Leaf Category (3+ Levels)",
    passed: categoryDepthPassed,
    points: depthCount >= 3 ? 10 : depthCount === 2 ? 5 : 0,
    maxPoints: 10,
    detail:
      depthCount >= 3
        ? `${depthCount}-level leaf category unlocks Etsy sidebar filters & Google Shopping mapping.`
        : depthCount === 2
          ? "2-level category is too broad — drill down to 3+ levels for Etsy filters & Google Shopping."
          : "Missing or 1-level category — pick a specific 3+ level Etsy leaf category.",
  };

  // 6. Zero AI / dropship clichés (15 pts)
  const combinedLower = `${title}\n${description}`.toLowerCase();
  const matchedCliches = AI_CLICHE_PHRASES.filter((phrase) =>
    combinedLower.includes(phrase)
  );
  const clichesPassed = matchedCliches.length === 0;
  const clichesCheck: QualityCheckResult = {
    id: "zero_ai_cliches",
    label: "Zero Generic AI Clichés",
    passed: clichesPassed,
    points: clichesPassed ? 15 : 0,
    maxPoints: 15,
    detail: clichesPassed
      ? "Clean, grounded editorial tone without generic hype."
      : `Remove generic phrasing: ${matchedCliches.map((c) => `"${c}"`).join(", ")}.`,
  };

  // 7. Evidence & scannable depth (10 pts)
  const hasStructure = description.includes("\n");
  const depthPassed =
    evidenceCount >= 2 && description.length >= 220 && hasStructure;
  const depthCheck: QualityCheckResult = {
    id: "evidence_and_depth",
    label: "Evidence & Scannable Depth",
    passed: depthPassed,
    points: depthPassed ? 10 : description.length >= 160 && hasStructure ? 5 : 0,
    maxPoints: 10,
    detail: depthPassed
      ? `${evidenceCount} evidence facts, ${description.length} chars with structured breaks.`
      : `Needs >=2 evidence facts (${evidenceCount}), >=220 chars (${description.length}), and line breaks.`,
  };

  // 8. Buyer clarity & shop policy footer (10 pts)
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
    searchSnippetCheck,
    categoryDepthCheck,
    clichesCheck,
    depthCheck,
    clarityCheck,
  ];
  const score = checks.reduce((sum, c) => sum + c.points, 0);
  const grade: ListingQualityReport["grade"] =
    score >= 85 ? "High-Ticket Ready" : score >= 65 ? "Solid" : "Needs Polish";

  return { score, grade, checks };
}
