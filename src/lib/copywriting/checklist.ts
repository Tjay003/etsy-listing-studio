import {
  BANNED_PHRASE_CODES,
  MISSING_CATEGORY_CODE,
  type ListingValidationIssueV1,
} from "@/lib/domain/contracts";

export interface ChecklistItem {
  ok: boolean;
  label: string;
}

/** Banned-phrase and category items for the Studio checklist, from live validation issues. */
export function checklistItems(issues: ListingValidationIssueV1[]): {
  bannedPhrases: ChecklistItem;
  category: ChecklistItem;
} {
  const banned = issues.filter((i) => BANNED_PHRASE_CODES.includes(i.code)).length;
  const categoryMissing = issues.some((i) => i.code === MISSING_CATEGORY_CODE);
  return {
    bannedPhrases: {
      ok: banned === 0,
      label: `${banned} banned ${banned === 1 ? "phrase" : "phrases"}`,
    },
    category: {
      ok: !categoryMissing,
      label: categoryMissing ? "Category missing" : "Category set",
    },
  };
}
