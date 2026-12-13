import { describe, expect, it } from "vitest";
import { checklistItems } from "@/lib/copywriting/checklist";
import { validateCopywritingDraft } from "@/lib/domain/contracts";

const clean = {
  title: "Brass Desk Lamp",
  description: "A warm brass lamp for your study.",
  tags: ["brass lamp"],
  category: "Home & Living > Lighting",
  price: null,
};

function issuesFor(
  listing: Partial<typeof clean>,
  bannedLanguage?: string,
) {
  return validateCopywritingDraft(
    { listing: { ...clean, ...listing } },
    { bannedLanguage },
  );
}

describe("checklistItems", () => {
  it("shows Category missing when the category is empty", () => {
    const { category } = checklistItems(issuesFor({ category: "" }));
    expect(category).toEqual({ ok: false, label: "Category missing" });
  });

  it("counts one shop-banned phrase", () => {
    const { bannedPhrases } = checklistItems(
      issuesFor({ description: "A cheap brass lamp." }, "cheap"),
    );
    expect(bannedPhrases).toEqual({ ok: false, label: "1 banned phrase" });
  });

  it("counts generic and shop banned phrases together", () => {
    const { bannedPhrases } = checklistItems(
      issuesFor(
        { description: "A cheap lamp, according to supplier specifications." },
        "cheap",
      ),
    );
    expect(bannedPhrases).toEqual({ ok: false, label: "2 banned phrases" });
  });

  it("gives both green for a clean draft", () => {
    expect(checklistItems(issuesFor({}))).toEqual({
      bannedPhrases: { ok: true, label: "0 banned phrases" },
      category: { ok: true, label: "Category set" },
    });
  });
});
