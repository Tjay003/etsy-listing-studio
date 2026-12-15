import { sanitizeUntrusted } from "@/lib/cli-sandbox";
import type { Db } from "./errors";

export const MAX_SIBLING_SHOPS = 5;

const DESCRIPTION_EXCERPT_MAX = 240;
const FLOW_PROMPT_EXCERPT_MAX = 220;
const SLOT_SUMMARY_MAX = 110;
const MAX_SLOT_SUMMARIES = 6;

export interface SiblingDraftContext {
  shopProfileId: string;
  shopName: string;
  productId: string;
  title: string;
  tags: string[];
  descriptionExcerpt: string;
}

export interface SiblingSceneContext {
  shopProfileId: string;
  shopName: string;
  productId: string;
  flowPromptExcerpt: string;
  slotSummaries: string[];
}

export interface SiblingDifferentiationContext {
  drafts: SiblingDraftContext[];
  scenes: SiblingSceneContext[];
}

export interface SiblingLookupProduct {
  id?: string | null;
  shop_profile_id?: string | null;
  product_group_id?: string | null;
  source_key?: string | null;
}

interface SiblingProductRow {
  id: string;
  shop_profile_id: string;
  created_at?: string | null;
}

interface ShopProfileRow {
  id: string;
  shop_name: string | null;
}

interface SiblingDraftRow {
  product_id: string;
  version?: number | null;
  title?: string | null;
  description?: string | null;
  tags?: string[] | null;
}

interface SiblingPromptSlot {
  label?: unknown;
  prompt?: unknown;
}

interface SiblingScenePackRow {
  product_id: string;
  flow_prompt?: string | null;
  prompts?: unknown;
  created_at?: string | null;
}

function compactText(value: unknown, max: number): string {
  const collapsed = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  return sanitizeUntrusted(collapsed, max);
}

/**
 * Loads active (non-trashed) sibling shop drafts and scene prompt summaries
 * for a product in the same Workspace, deduplicated to 1 latest product per
 * distinct Shop Profile and capped at `MAX_SIBLING_SHOPS`.
 */
export async function loadSiblingDifferentiationContext(
  db: Db,
  params: {
    workspaceId: string;
    product: SiblingLookupProduct;
  }
): Promise<SiblingDifferentiationContext> {
  const { workspaceId, product } = params;
  const shopProfileId =
    typeof product?.shop_profile_id === "string" ? product.shop_profile_id.trim() : "";
  if (!shopProfileId) {
    return { drafts: [], scenes: [] };
  }

  const productGroupId =
    typeof product?.product_group_id === "string" ? product.product_group_id.trim() : "";
  const rawSourceKey =
    typeof product?.source_key === "string" ? product.source_key.trim() : "";
  const sourceKey =
    rawSourceKey && !rawSourceKey.startsWith("manual:") ? rawSourceKey : "";

  if (!productGroupId && !sourceKey) {
    return { drafts: [], scenes: [] };
  }

  const buildSiblingQuery = (column: "product_group_id" | "source_key", value: string) =>
    db
      .from("source_products")
      .select("id, shop_profile_id, created_at")
      .eq("workspace_id", workspaceId)
      .eq(column, value)
      .neq("shop_profile_id", shopProfileId)
      .is("trashed_at", null)
      .order("created_at", { ascending: false });

  const queries = [];
  if (productGroupId) queries.push(buildSiblingQuery("product_group_id", productGroupId));
  if (sourceKey) queries.push(buildSiblingQuery("source_key", sourceKey));

  const results = await Promise.all(queries);
  const candidateById = new Map<string, SiblingProductRow>();

  for (const res of results) {
    if (res.error) {
      throw new Error(`Failed to load sibling products: ${res.error.message}`);
    }
    for (const row of (res.data ?? []) as SiblingProductRow[]) {
      if (
        !row?.id ||
        !row.shop_profile_id ||
        row.shop_profile_id === shopProfileId ||
        row.id === product.id
      ) {
        continue;
      }
      if (!candidateById.has(row.id)) {
        candidateById.set(row.id, row);
      }
    }
  }

  if (candidateById.size === 0) {
    return { drafts: [], scenes: [] };
  }

  const sortedCandidates = Array.from(candidateById.values()).sort((a, b) =>
    String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
  );

  const siblingByShop = new Map<string, SiblingProductRow>();
  for (const row of sortedCandidates) {
    if (!siblingByShop.has(row.shop_profile_id)) {
      siblingByShop.set(row.shop_profile_id, row);
      if (siblingByShop.size >= MAX_SIBLING_SHOPS) break;
    }
  }

  const siblings = Array.from(siblingByShop.values());
  const siblingProductIds = siblings.map((s) => s.id);
  const siblingShopIds = siblings.map((s) => s.shop_profile_id);

  const [shopsRes, draftsRes, packsRes] = await Promise.all([
    db
      .from("shop_profiles")
      .select("id, shop_name")
      .eq("workspace_id", workspaceId)
      .in("id", siblingShopIds),
    db
      .from("listing_drafts")
      .select("product_id, version, title, description, tags")
      .eq("workspace_id", workspaceId)
      .in("product_id", siblingProductIds)
      .order("version", { ascending: false }),
    db
      .from("scene_prompt_packs")
      .select("product_id, flow_prompt, prompts, created_at")
      .eq("workspace_id", workspaceId)
      .in("product_id", siblingProductIds)
      .order("created_at", { ascending: false }),
  ]);

  if (shopsRes.error) {
    throw new Error(`Failed to load sibling shop profiles: ${shopsRes.error.message}`);
  }
  if (draftsRes.error) {
    throw new Error(`Failed to load sibling listing drafts: ${draftsRes.error.message}`);
  }
  if (packsRes.error) {
    throw new Error(`Failed to load sibling scene prompt packs: ${packsRes.error.message}`);
  }

  const shopNameById = new Map<string, string>();
  for (const shop of (shopsRes.data ?? []) as ShopProfileRow[]) {
    if (shop?.id) {
      shopNameById.set(shop.id, compactText(shop.shop_name, 80) || "Sibling Shop");
    }
  }

  const latestDraftByProduct = new Map<string, SiblingDraftRow>();
  for (const row of (draftsRes.data ?? []) as SiblingDraftRow[]) {
    if (!row?.product_id) continue;
    const existing = latestDraftByProduct.get(row.product_id);
    if (!existing || Number(row.version ?? 0) > Number(existing.version ?? 0)) {
      latestDraftByProduct.set(row.product_id, row);
    }
  }

  const latestPackByProduct = new Map<string, SiblingScenePackRow>();
  for (const row of (packsRes.data ?? []) as SiblingScenePackRow[]) {
    if (!row?.product_id) continue;
    const existing = latestPackByProduct.get(row.product_id);
    if (!existing || String(row.created_at ?? "") > String(existing.created_at ?? "")) {
      latestPackByProduct.set(row.product_id, row);
    }
  }

  const drafts: SiblingDraftContext[] = [];
  const scenes: SiblingSceneContext[] = [];

  for (const sib of siblings) {
    const shopName = shopNameById.get(sib.shop_profile_id) || "Sibling Shop";

    const draft = latestDraftByProduct.get(sib.id);
    if (draft) {
      const title = compactText(draft.title, 160);
      const tags = (Array.isArray(draft.tags) ? draft.tags : [])
        .slice(0, 13)
        .map((tag) => compactText(tag, 40))
        .filter(Boolean);
      const descriptionExcerpt = compactText(draft.description, DESCRIPTION_EXCERPT_MAX);

      if (title || tags.length > 0 || descriptionExcerpt) {
        drafts.push({
          shopProfileId: sib.shop_profile_id,
          shopName,
          productId: sib.id,
          title,
          tags,
          descriptionExcerpt,
        });
      }
    }

    const pack = latestPackByProduct.get(sib.id);
    if (pack) {
      const flowPromptExcerpt = compactText(pack.flow_prompt, FLOW_PROMPT_EXCERPT_MAX);
      const rawPrompts = Array.isArray(pack.prompts)
        ? (pack.prompts as SiblingPromptSlot[])
        : [];
      const slotSummaries: string[] = [];
      for (const slot of rawPrompts.slice(0, MAX_SLOT_SUMMARIES)) {
        const label = compactText(slot?.label, 40);
        const prompt = compactText(slot?.prompt, SLOT_SUMMARY_MAX);
        const combined = label && prompt ? `${label}: ${prompt}` : prompt || label;
        const bounded = compactText(combined, SLOT_SUMMARY_MAX);
        if (bounded) slotSummaries.push(bounded);
      }

      if (flowPromptExcerpt || slotSummaries.length > 0) {
        scenes.push({
          shopProfileId: sib.shop_profile_id,
          shopName,
          productId: sib.id,
          flowPromptExcerpt,
          slotSummaries,
        });
      }
    }
  }

  return { drafts, scenes };
}
