import { describe, expect, it } from "vitest";
import {
  formatAlsoInBadge,
  loadCatalogSiblingShops,
} from "@/services/product-lineage-service";
import type { Db } from "@/services/errors";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const SHOP_A = "aaaa1111-1111-4111-8111-111111111111";
const SHOP_B = "bbbb2222-2222-4222-8222-222222222222";
const SHOP_C = "cccc3333-3333-4333-8333-333333333333";
const SHOP_OTHER_WS = "dddd4444-4444-4444-8444-444444444444";

interface MockShop {
  id: string;
  workspace_id: string;
  shop_name: string;
}

interface MockProduct {
  id: string;
  workspace_id: string;
  shop_profile_id: string;
  product_group_id: string | null;
  source_key: string;
  trashed_at: string | null;
}

function createLineageMockDb(seed: {
  shops: MockShop[];
  products: MockProduct[];
}) {
  const queries: Array<{ table: string; ops: string[] }> = [];

  const db = {
    from(table: string) {
      const ops: string[] = [];
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];

      const builder = {
        select(cols: string) {
          ops.push(`select:${cols}`);
          return builder;
        },
        eq(col: string, val: unknown) {
          ops.push(`eq:${col}`);
          filters.push((row) => row[col] === val);
          return builder;
        },
        neq(col: string, val: unknown) {
          ops.push(`neq:${col}`);
          filters.push((row) => row[col] !== val);
          return builder;
        },
        is(col: string, val: unknown) {
          ops.push(`is:${col}:${String(val)}`);
          filters.push((row) => row[col] === val);
          return builder;
        },
        in(col: string, values: unknown[]) {
          ops.push(`in:${col}:${values.length}`);
          const set = new Set(values);
          filters.push((row) => set.has(row[col]));
          return builder;
        },
        or() {
          throw new Error("Raw .or() filter is forbidden");
        },
        then(
          resolve: (value: { data: unknown[]; error: null }) => unknown,
          reject?: (err: unknown) => unknown
        ) {
          queries.push({ table, ops });
          const source =
            table === "source_products"
              ? (seed.products as unknown as Record<string, unknown>[])
              : table === "shop_profiles"
                ? (seed.shops as unknown as Record<string, unknown>[])
                : [];
          const data = source.filter((row) => filters.every((fn) => fn(row)));
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };

      return builder;
    },
  } as unknown as Db;

  return { db, queries };
}

describe("formatAlsoInBadge", () => {
  it("returns null for empty shop lists", () => {
    expect(formatAlsoInBadge([])).toBeNull();
  });

  it("formats a single sibling shop without collapsing", () => {
    expect(formatAlsoInBadge(["Lumen Brass"])).toEqual({
      label: "Also in: Lumen Brass",
      title: "Also in: Lumen Brass",
    });
  });

  it("collapses multiple sibling shops with +N and preserves all names in title", () => {
    expect(formatAlsoInBadge(["Atelier North", "Studio Coast"])).toEqual({
      label: "Also in: Atelier North +1",
      title: "Also in: Atelier North, Studio Coast",
    });
    expect(
      formatAlsoInBadge(["Atelier North", "Studio Coast", "Vesper Home"])
    ).toEqual({
      label: "Also in: Atelier North +2",
      title: "Also in: Atelier North, Studio Coast, Vesper Home",
    });
  });
});

describe("loadCatalogSiblingShops", () => {
  it("returns {} without querying when products have no group IDs or non-manual source keys", async () => {
    const { db, queries } = createLineageMockDb({ shops: [], products: [] });

    expect(
      await loadCatalogSiblingShops(db, {
        workspaceId: WS_A,
        activeShopProfileId: SHOP_A,
        products: [],
      })
    ).toEqual({});

    expect(
      await loadCatalogSiblingShops(db, {
        workspaceId: WS_A,
        activeShopProfileId: SHOP_A,
        products: [
          {
            id: "p-manual-uncloned",
            product_group_id: null,
            source_key: "manual:11111111",
          },
        ],
      })
    ).toEqual({});

    expect(queries).toHaveLength(0);
  });

  it("resolves batched siblings via product_group_id and source_key, excludes Trash and other Workspaces, and avoids N+1", async () => {
    const groupA = "99999999-1111-4111-8111-111111111111";
    const groupB = "99999999-2222-4222-8222-222222222222";
    const shops: MockShop[] = [
      { id: SHOP_A, workspace_id: WS_A, shop_name: "Shop A" },
      { id: SHOP_B, workspace_id: WS_A, shop_name: "Shop B" },
      { id: SHOP_C, workspace_id: WS_A, shop_name: "Shop C" },
      { id: SHOP_OTHER_WS, workspace_id: WS_B, shop_name: "Foreign Shop" },
    ];
    const products: MockProduct[] = [
      // Active shop products
      {
        id: "prod-a-1",
        workspace_id: WS_A,
        shop_profile_id: SHOP_A,
        product_group_id: groupA,
        source_key: "manual:aaa",
        trashed_at: null,
      },
      {
        id: "prod-a-2",
        workspace_id: WS_A,
        shop_profile_id: SHOP_A,
        product_group_id: null,
        source_key: "aliexpress:1005001",
        trashed_at: null,
      },
      {
        id: "prod-a-3",
        workspace_id: WS_A,
        shop_profile_id: SHOP_A,
        product_group_id: groupB,
        source_key: "aliexpress:1005002",
        trashed_at: null,
      },
      {
        id: "prod-a-alone",
        workspace_id: WS_A,
        shop_profile_id: SHOP_A,
        product_group_id: null,
        source_key: "aliexpress:9999999",
        trashed_at: null,
      },
      // Sibling rows:
      // prod-a-1 cloned to Shop C (active) and Shop B (trashed -> excluded)
      {
        id: "prod-c-1",
        workspace_id: WS_A,
        shop_profile_id: SHOP_C,
        product_group_id: groupA,
        source_key: "manual:ccc",
        trashed_at: null,
      },
      {
        id: "prod-b-1-trashed",
        workspace_id: WS_A,
        shop_profile_id: SHOP_B,
        product_group_id: groupA,
        source_key: "manual:bbb",
        trashed_at: "2026-12-01T00:00:00Z",
      },
      // prod-a-2 independently harvested in Shop B and Shop C (same source_key)
      {
        id: "prod-b-2",
        workspace_id: WS_A,
        shop_profile_id: SHOP_B,
        product_group_id: null,
        source_key: "aliexpress:1005001",
        trashed_at: null,
      },
      {
        id: "prod-c-2",
        workspace_id: WS_A,
        shop_profile_id: SHOP_C,
        product_group_id: null,
        source_key: "aliexpress:1005001",
        trashed_at: null,
      },
      // prod-a-3 matches Shop B on BOTH product_group_id and source_key (deduplicated)
      {
        id: "prod-b-3",
        workspace_id: WS_A,
        shop_profile_id: SHOP_B,
        product_group_id: groupB,
        source_key: "aliexpress:1005002",
        trashed_at: null,
      },
      // Foreign workspace shares same source_key -> must never appear
      {
        id: "prod-other-ws",
        workspace_id: WS_B,
        shop_profile_id: SHOP_OTHER_WS,
        product_group_id: groupA,
        source_key: "aliexpress:1005001",
        trashed_at: null,
      },
    ];

    const { db, queries } = createLineageMockDb({ shops, products });
    const catalogProducts = products.slice(0, 4);

    // With shopProfiles provided: zero shop_profiles queries, only 2 batched source_products queries
    const withPassedShops = await loadCatalogSiblingShops(db, {
      workspaceId: WS_A,
      activeShopProfileId: SHOP_A,
      products: catalogProducts,
      shopProfiles: shops.filter((s) => s.workspace_id === WS_A),
    });

    expect(withPassedShops).toEqual({
      "prod-a-1": ["Shop C"],
      "prod-a-2": ["Shop B", "Shop C"],
      "prod-a-3": ["Shop B"],
    });
    expect(queries.map((q) => q.table)).toEqual([
      "source_products",
      "source_products",
    ]);

    // Without shopProfiles: falls back to one batched shop_profiles lookup
    queries.length = 0;
    const withoutPassedShops = await loadCatalogSiblingShops(db, {
      workspaceId: WS_A,
      activeShopProfileId: SHOP_A,
      products: catalogProducts,
    });

    expect(withoutPassedShops).toEqual(withPassedShops);
    expect(queries.map((q) => q.table)).toEqual([
      "source_products",
      "source_products",
      "shop_profiles",
    ]);
  });
});
