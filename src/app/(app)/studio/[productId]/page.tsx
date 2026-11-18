import { notFound } from "next/navigation";
import { requireAppSession } from "@/lib/app-session";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import { getListingDrafts } from "@/services/copywriting-service";
import { listSceneVariants } from "@/services/scene-generation-service";
import { StudioView } from "./studio-view";

export const dynamic = "force-dynamic";

export default async function StudioProductPage({
  params,
}: {
  params: { productId: string };
}) {
  const { db, workspace, activeShop } = await requireAppSession();

  // Load product
  const { data: product, error: prodErr } = await db
    .from("source_products")
    .select("*")
    .eq("workspace_id", workspace.id)
    .eq("id", params.productId)
    .maybeSingle();

  if (prodErr || !product) {
    notFound();
  }

  // Load images
  const { data: images } = await db
    .from("product_images")
    .select("*")
    .eq("workspace_id", workspace.id)
    .eq("product_id", params.productId)
    .order("sort_index", { ascending: true });

  // Load drafts
  const drafts = await getListingDrafts(db, workspace.id, params.productId);

  // Load scene variants
  const variants = await listSceneVariants(db, workspace.id, params.productId);

  // Load any active job for this product
  const { data: activeJob } = await db
    .from("jobs")
    .select("*")
    .eq("workspace_id", workspace.id)
    .eq("product_id", params.productId)
    .in("status", ["queued", "processing"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // Load prev and next products for navigation
  const { data: allProducts } = await db
    .from("source_products")
    .select("id")
    .eq("workspace_id", workspace.id)
    .eq("shop_profile_id", product.shop_profile_id)
    .is("trashed_at", null)
    .order("item_number", { ascending: true });

  let prevProductId: string | null = null;
  let nextProductId: string | null = null;
  if (allProducts && allProducts.length > 0) {
    const currentIndex = allProducts.findIndex((p) => p.id === product.id);
    if (currentIndex > 0) prevProductId = allProducts[currentIndex - 1].id;
    if (currentIndex >= 0 && currentIndex < allProducts.length - 1) {
      nextProductId = allProducts[currentIndex + 1].id;
    }
  }

  return (
    <StudioView
      workspaceId={workspace.id}
      copywritingMode={(workspace.copywriting_mode as any) || "cli_queue"}
      billingEnabled={isBillingEnabled()}
      aiCapabilities={getAiCapabilities()}
      product={product}
      images={images || []}
      drafts={drafts}
      variants={variants}
      activeJob={activeJob}
      shopProfile={activeShop}
      prevProductId={prevProductId}
      nextProductId={nextProductId}
    />
  );
}
