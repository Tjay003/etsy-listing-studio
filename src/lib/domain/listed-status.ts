export type ListedToggleStatus = "published" | "approved" | "draft";

/** True when a source product has been marked listed on Etsy (`status === "published"`). */
export function isProductListed(status: string | null | undefined): boolean {
  return status === "published";
}

/**
 * Resolves the next `source_products.status` when toggling Listed on or off.
 * Unlisting reverts to `approved` if any approved Listing Draft exists, else `draft`.
 */
export function resolveListedToggleStatus({
  nextListed,
  hasApprovedDraft,
}: {
  nextListed: boolean;
  hasApprovedDraft: boolean;
}): ListedToggleStatus {
  if (nextListed) return "published";
  return hasApprovedDraft ? "approved" : "draft";
}

/** Approving a draft keeps `published` products listed instead of un-listing them. */
export function resolveStatusAfterDraftApproval(
  currentStatus: string | null | undefined
): "published" | "approved" {
  return isProductListed(currentStatus) ? "published" : "approved";
}

export interface BulkListedCandidate<
  TStatus extends string | null | undefined = string | null | undefined,
> {
  id: string;
  status: TStatus;
  trashed_at?: string | null;
  hasApprovedDraft: boolean;
}

export interface PlannedBulkListedUpdate<
  TStatus extends string | null | undefined = string | null | undefined,
> {
  id: string;
  previousStatus: TStatus;
  nextStatus: ListedToggleStatus;
}

/** Plans optimistic + API status updates for selected non-trashed products. */
export function planBulkListedUpdates<
  TStatus extends string | null | undefined = string | null | undefined,
>(
  products: ReadonlyArray<BulkListedCandidate<TStatus>>,
  selectedIds: ReadonlyArray<string>,
  nextListed: boolean
): PlannedBulkListedUpdate<TStatus>[] {
  const selectedSet = new Set(selectedIds);
  const updates: PlannedBulkListedUpdate<TStatus>[] = [];
  for (const product of products) {
    if (!selectedSet.has(product.id) || product.trashed_at) continue;
    updates.push({
      id: product.id,
      previousStatus: product.status,
      nextStatus: resolveListedToggleStatus({
        nextListed,
        hasApprovedDraft: product.hasApprovedDraft,
      }),
    });
  }
  return updates;
}
