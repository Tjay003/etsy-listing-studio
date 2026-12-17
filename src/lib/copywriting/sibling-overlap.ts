import type { SiblingDraftContext } from "@/services/sibling-context-service";

export const TITLE_OVERLAP_THRESHOLD = 0.6;
export const SHARED_TAGS_THRESHOLD = 6;

const TITLE_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
  "your",
  "our",
]);

export interface SiblingOverlapCandidate {
  shopProfileId: string;
  shopName: string;
  title?: string | null;
  tags?: readonly string[] | null;
}

export interface SiblingOverlapWarning {
  shopProfileId: string;
  shopName: string;
  titleOverlapRatio: number;
  titleOverlapPercent: number;
  sharedTagCount: number;
  sharedTags: string[];
  triggersTitle: boolean;
  triggersTags: boolean;
}

function normalizeTitleWords(title: string | null | undefined): Set<string> {
  const tokens = String(title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/);
  const words = new Set<string>();
  for (const token of tokens) {
    if (token && !TITLE_STOP_WORDS.has(token)) {
      words.add(token);
    }
  }
  return words;
}

function normalizeTags(tags: readonly string[] | null | undefined): Set<string> {
  const normalized = new Set<string>();
  for (const tag of tags ?? []) {
    const clean = String(tag ?? "").trim().toLowerCase();
    if (clean) normalized.add(clean);
  }
  return normalized;
}

function overlapRank(w: SiblingOverlapWarning): [number, number] {
  const maxNormalized = Math.max(w.titleOverlapRatio, w.sharedTagCount / 13);
  const combined = w.titleOverlapRatio + w.sharedTagCount / 13;
  return [maxNormalized, combined];
}

function isHigherOverlap(a: SiblingOverlapWarning, b: SiblingOverlapWarning): boolean {
  const [aPrimary, aSecondary] = overlapRank(a);
  const [bPrimary, bSecondary] = overlapRank(b);
  if (aPrimary !== bPrimary) return aPrimary > bPrimary;
  if (aSecondary !== bSecondary) return aSecondary > bSecondary;
  return a.sharedTagCount > b.sharedTagCount;
}

/**
 * Compares the active listing draft against sibling shop drafts and returns
 * the highest-overlap warning when >= 60% title word containment overlap or
 * >= 6 shared tags is reached, or null when no sibling crosses either threshold.
 */
export function evaluateSiblingOverlap(
  draft: { title?: string | null; tags?: readonly string[] | null },
  siblingDrafts: readonly (SiblingDraftContext | SiblingOverlapCandidate)[] | null | undefined
): SiblingOverlapWarning | null {
  if (!siblingDrafts || siblingDrafts.length === 0) return null;

  const draftWords = normalizeTitleWords(draft.title);
  const draftTags = normalizeTags(draft.tags);

  let best: SiblingOverlapWarning | null = null;

  for (const sibling of siblingDrafts) {
    const siblingWords = normalizeTitleWords(sibling.title);
    let titleOverlapRatio = 0;
    if (draftWords.size > 0 && siblingWords.size > 0) {
      let wordIntersection = 0;
      for (const word of draftWords) {
        if (siblingWords.has(word)) wordIntersection += 1;
      }
      titleOverlapRatio =
        wordIntersection / Math.min(draftWords.size, siblingWords.size);
    }

    const siblingTags = normalizeTags(sibling.tags);
    const sharedTags: string[] = [];
    for (const tag of draftTags) {
      if (siblingTags.has(tag)) sharedTags.push(tag);
    }

    const sharedTagCount = sharedTags.length;
    const triggersTitle = titleOverlapRatio >= TITLE_OVERLAP_THRESHOLD;
    const triggersTags = sharedTagCount >= SHARED_TAGS_THRESHOLD;

    if (!triggersTitle && !triggersTags) continue;

    const candidate: SiblingOverlapWarning = {
      shopProfileId: sibling.shopProfileId,
      shopName: sibling.shopName,
      titleOverlapRatio,
      titleOverlapPercent: Math.round(titleOverlapRatio * 100),
      sharedTagCount,
      sharedTags,
      triggersTitle,
      triggersTags,
    };

    if (!best || isHigherOverlap(candidate, best)) {
      best = candidate;
    }
  }

  return best;
}
