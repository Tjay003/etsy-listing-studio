import { requireAppSession } from "@/lib/app-session";
import { GOOGLE_APPS_SCRIPT_TEMPLATE } from "@/lib/export/google-apps-script-template";
import { SheetsClientView } from "./sheets-client";

export const dynamic = "force-dynamic";

export default async function SheetsPage() {
  const { db, workspace, shopProfiles, activeShop } = await requireAppSession();

  // Query products, drafts, and scene variants in parallel
  const [{ data: products }, { data: drafts }, { data: scenes }] = await Promise.all([
    db
      .from("source_products")
      .select(`
        *,
        shop_profile:shop_profiles!source_products_shop_profile_id_fkey(*)
      `)
      .eq("workspace_id", workspace.id)
      .is("trashed_at", null)
      .order("item_number", { ascending: true }),
    db
      .from("listing_drafts")
      .select("*")
      .eq("workspace_id", workspace.id)
      .order("version", { ascending: false }),
    db
      .from("scene_variants")
      .select("*")
      .eq("workspace_id", workspace.id),
  ]);

  const productList = products || [];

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
      products={enrichedProducts as unknown as Parameters<typeof SheetsClientView>[0]["products"]}
      scriptTemplate={GOOGLE_APPS_SCRIPT_TEMPLATE}
    />
  );
}
