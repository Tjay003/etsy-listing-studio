import type { Db } from "./errors";

const ID_LOOKUP_CHUNK = 100;

export interface LineageProductInput {
  id: string;
  product_group_id?: string | null;
  source_key?: string | null;
}

export interface ShopProfileSummary {
  id: string;
  shop_name: string;
}

export interface LoadCatalogSiblingShopsParams {
  workspaceId: string;
  activeShopProfileId: string;
  products: readonly LineageProductInput[];
  shopProfiles?: readonly ShopProfileSummary[];
}

export interface AlsoInBadge {
  label: string;
  title: string;
}

interface SiblingProductRow {
  shop_profile_id: string;
  product_group_id: string | null;
  source_key: string;
}

function chunkArray<T>(items: readonly T[], size = ID_LOOKUP_CHUNK): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function addShopName(
  map: Map<string, Set<string>>,
  key: string,
  shopName: string
): void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(shopName);
}

/**
 * Loads deduplicated, sorted sibling shop names for a batch of Catalog products
 * by matching active (non-trashed) products in other Shop Profiles within the
 * same Workspace via `product_group_id` or non-manual `source_key`.
 */
export async function loadCatalogSiblingShops(
  db: Db,
  params: LoadCatalogSiblingShopsParams
): Promise<Record<string, string[]>> {
  const { workspaceId, activeShopProfileId, products, shopProfiles } = params;

  if (
    products.length === 0 ||
    (shopProfiles &&
      shopProfiles.length > 0 &&
      !shopProfiles.some((s) => s.id !== activeShopProfileId))
  ) {
    return {};
  }

  const groupIdSet = new Set<string>();
  const sourceKeySet = new Set<string>();

  for (const product of products) {
    const groupId = product.product_group_id?.trim();
    if (groupId) groupIdSet.add(groupId);

    const sourceKey = product.source_key?.trim();
    if (sourceKey && !sourceKey.startsWith("manual:")) {
      sourceKeySet.add(sourceKey);
    }
  }

  const groupIds = Array.from(groupIdSet);
  const sourceKeys = Array.from(sourceKeySet);
  if (groupIds.length === 0 && sourceKeys.length === 0) {
    return {};
  }

  const querySiblingRows = async (
    column: "product_group_id" | "source_key",
    values: string[]
  ): Promise<SiblingProductRow[]> => {
    const { data, error } = await db
      .from("source_products")
      .select("shop_profile_id, product_group_id, source_key")
      .eq("workspace_id", workspaceId)
      .neq("shop_profile_id", activeShopProfileId)
      .is("trashed_at", null)
      .in(column, values);

    if (error) {
      throw new Error(`Failed to load sibling products: ${error.message}`);
    }
    return (data ?? []) as SiblingProductRow[];
  };

  const batchResults = await Promise.all([
    ...chunkArray(groupIds).map((chunk) =>
      querySiblingRows("product_group_id", chunk)
    ),
    ...chunkArray(sourceKeys).map((chunk) =>
      querySiblingRows("source_key", chunk)
    ),
  ]);

  const siblingRows = batchResults.flat();
  if (siblingRows.length === 0) {
    return {};
  }

  const shopNameById = new Map<string, string>();
  if (shopProfiles) {
    for (const shop of shopProfiles) {
      shopNameById.set(shop.id, shop.shop_name);
    }
  } else {
    const missingShopIds = Array.from(
      new Set(
        siblingRows
          .map((row) => row.shop_profile_id)
          .filter((id) => id && id !== activeShopProfileId)
      )
    );
    if (missingShopIds.length > 0) {
      const shopChunks = await Promise.all(
        chunkArray(missingShopIds).map(async (chunk) => {
          const { data, error } = await db
            .from("shop_profiles")
            .select("id, shop_name")
            .eq("workspace_id", workspaceId)
            .in("id", chunk);

          if (error) {
            throw new Error(
              `Failed to load sibling shop profiles: ${error.message}`
            );
          }
          return (data ?? []) as ShopProfileSummary[];
        })
      );
      for (const shop of shopChunks.flat()) {
        shopNameById.set(shop.id, shop.shop_name);
      }
    }
  }

  const shopsByGroupId = new Map<string, Set<string>>();
  const shopsBySourceKey = new Map<string, Set<string>>();

  for (const row of siblingRows) {
    if (row.shop_profile_id === activeShopProfileId) continue;
    const shopName = shopNameById.get(row.shop_profile_id);
    if (!shopName) continue;

    if (row.product_group_id) {
      addShopName(shopsByGroupId, row.product_group_id, shopName);
    }
    if (row.source_key && !row.source_key.startsWith("manual:")) {
      addShopName(shopsBySourceKey, row.source_key, shopName);
    }
  }

  const result: Record<string, string[]> = {};
  for (const product of products) {
    const names = new Set<string>();
    const groupId = product.product_group_id?.trim();
    if (groupId) {
      for (const name of shopsByGroupId.get(groupId) ?? []) {
        names.add(name);
      }
    }
    const sourceKey = product.source_key?.trim();
    if (sourceKey && !sourceKey.startsWith("manual:")) {
      for (const name of shopsBySourceKey.get(sourceKey) ?? []) {
        names.add(name);
      }
    }
    if (names.size > 0) {
      result[product.id] = Array.from(names).sort((a, b) =>
        a.localeCompare(b)
      );
    }
  }

  return result;
}

/**
 * Formats sibling shop names into a compact Catalog badge label and full hover title.
 */
export function formatAlsoInBadge(
  shopNames: readonly string[]
): AlsoInBadge | null {
  if (!shopNames || shopNames.length === 0) return null;
  if (shopNames.length === 1) {
    const text = `Also in: ${shopNames[0]}`;
    return { label: text, title: text };
  }
  return {
    label: `Also in: ${shopNames[0]} +${shopNames.length - 1}`,
    title: `Also in: ${shopNames.join(", ")}`,
  };
}
