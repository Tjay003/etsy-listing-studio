import { describe, expect, it } from "vitest";
import {
  isProductListed,
  planBulkListedUpdates,
  resolveListedToggleStatus,
} from "@/lib/domain/listed-status";

describe("listed-status domain", () => {
  describe("isProductListed", () => {
    it("returns true only for published status", () => {
      expect(isProductListed("published")).toBe(true);
      expect(isProductListed("draft")).toBe(false);
      expect(isProductListed("approved")).toBe(false);
      expect(isProductListed("archived")).toBe(false);
      expect(isProductListed("rejected")).toBe(false);
      expect(isProductListed(null)).toBe(false);
      expect(isProductListed(undefined)).toBe(false);
      expect(isProductListed("")).toBe(false);
    });
  });

  describe("resolveListedToggleStatus", () => {
    it("returns published when nextListed is true regardless of approval", () => {
      expect(
        resolveListedToggleStatus({ nextListed: true, hasApprovedDraft: false })
      ).toBe("published");
      expect(
        resolveListedToggleStatus({ nextListed: true, hasApprovedDraft: true })
      ).toBe("published");
    });

    it("returns approved when unlisting a product with an approved draft", () => {
      expect(
        resolveListedToggleStatus({ nextListed: false, hasApprovedDraft: true })
      ).toBe("approved");
    });

    it("returns draft when unlisting a product without an approved draft", () => {
      expect(
        resolveListedToggleStatus({ nextListed: false, hasApprovedDraft: false })
      ).toBe("draft");
    });
  });

  describe("planBulkListedUpdates", () => {
    it("targets only non-trashed selected products and resolves each status independently", () => {
      const updates = planBulkListedUpdates(
        [
          {
            id: "p1",
            status: "published",
            trashed_at: null,
            hasApprovedDraft: true,
          },
          {
            id: "p2",
            status: "published",
            trashed_at: null,
            hasApprovedDraft: false,
          },
          {
            id: "p3",
            status: "published",
            trashed_at: "2026-12-01T00:00:00Z",
            hasApprovedDraft: true,
          },
          {
            id: "p4",
            status: "draft",
            trashed_at: null,
            hasApprovedDraft: false,
          },
        ],
        ["p1", "p2", "p3"],
        false
      );

      expect(updates).toEqual([
        { id: "p1", previousStatus: "published", nextStatus: "approved" },
        { id: "p2", previousStatus: "published", nextStatus: "draft" },
      ]);
    });

    it("marks all selected non-trashed products as published when nextListed is true", () => {
      const updates = planBulkListedUpdates(
        [
          {
            id: "p1",
            status: "draft",
            trashed_at: null,
            hasApprovedDraft: false,
          },
          {
            id: "p2",
            status: "approved",
            trashed_at: null,
            hasApprovedDraft: true,
          },
        ],
        ["p1", "p2"],
        true
      );

      expect(updates).toEqual([
        { id: "p1", previousStatus: "draft", nextStatus: "published" },
        { id: "p2", previousStatus: "approved", nextStatus: "published" },
      ]);
    });
  });
});
