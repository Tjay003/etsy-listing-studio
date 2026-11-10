import { requireAppSession } from "@/lib/app-session";
import { GOOGLE_APPS_SCRIPT_TEMPLATE } from "@/lib/export/google-apps-script-template";
import { SheetsClientView } from "./sheets-client";

export const dynamic = "force-dynamic";

export default async function SheetsPage() {
  const { db, workspace, shopProfiles, activeShop } = await requireAppSession();

  // Query products for active shop (or all shops in workspace)
  const { data: products } = await db
    .from("source_products")
    .select(`
      *,
      shop_profile:shop_profiles!source_products_shop_profile_id_fkey(*)
    `)
    .eq("workspace_id", workspace.id)
    .is("trashed_at", null)
    .order("item_number", { ascending: true });

  const productList = products || [];

  // Query drafts for these products
  const productIds = productList.map((p) => p.id);
  const { data: drafts } = productIds.length > 0
    ? await db
        .from("listing_drafts")
        .select("*")
        .eq("workspace_id", workspace.id)
        .in("product_id", productIds)
        .order("version", { ascending: false })
    : { data: [] };

  // Query scene variants for these products
  const { data: scenes } = productIds.length > 0
    ? await db
        .from("scene_variants")
        .select("*")
        .eq("workspace_id", workspace.id)
        .in("product_id", productIds)
    : { data: [] };

  // Map latest draft and scenes to each product
  const enrichedProducts = productList.map((prod) => {
    const prodDrafts = (drafts || []).filter((d) => d.product_id === prod.id);
    const latestApproved = prodDrafts.find((d) => d.review_status === "approved");
    const draft = latestApproved || prodDrafts[0] || null;

    const prodScenes = (scenes || []).filter((s) => s.product_id === prod.id);

    return {
      ...prod,
      draft,
      scenes: prodScenes,
      approvedScenesCount: prodScenes.filter((s) => Boolean(s.approved)).length,
    };
  });

  return (
    <SheetsClientView
      workspaceId={workspace.id}
      shopProfiles={shopProfiles}
      initialActiveShopId={activeShop.id}
      products={enrichedProducts}
      scriptTemplate={GOOGLE_APPS_SCRIPT_TEMPLATE}
    />
  );
}
