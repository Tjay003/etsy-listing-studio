import { Suspense } from "react";
import Link from "next/link";
import { requireAppSession } from "@/lib/app-session";
import { Sparkles, PackagePlus } from "lucide-react";
import { RouteLoadingSkeleton } from "../_components/route-loading-skeleton";
import { loadStudioProductView } from "./_lib/load-studio-view";

export const dynamic = "force-dynamic";

export default function StudioIndexPage(props: {
  searchParams?: Promise<{ product?: string }>;
}) {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/studio" />}>
      <StudioIndexContent searchParams={props.searchParams} />
    </Suspense>
  );
}

async function StudioIndexContent(props: {
  searchParams?: Promise<{ product?: string }>;
}) {
  const searchParams = await props.searchParams;
  const { db, workspace, shopProfiles, activeShop, wallet } = await requireAppSession();

  let targetProductId = searchParams?.product;

  if (!targetProductId) {
    const { data: firstProduct } = await db
      .from("source_products")
      .select("id")
      .eq("workspace_id", workspace.id)
      .eq("shop_profile_id", activeShop.id)
      .is("trashed_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    targetProductId = firstProduct?.id;
  }

  if (targetProductId) {
    return loadStudioProductView({
      db,
      workspace,
      shopProfiles,
      activeShop,
      wallet,
      productId: targetProductId,
    });
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-[calc(100vh-120px)] p-6 text-center">
      <div className="card max-w-md p-8 flex flex-col items-center gap-4 shadow-hard-md">
        <div className="w-14 h-14 rounded-full bg-accent/20 border-2 border-line grid place-items-center text-accent-on">
          <Sparkles size={28} className="text-accent" />
        </div>
        <h1 className="font-display text-xl font-bold text-ink">
          Listing & Scene Studio
        </h1>
        <p className="font-display text-sm text-muted">
          No products imported into this shop yet. Ingest your first product from AliExpress or drop photos to inspect evidence and generate Etsy listings.
        </p>
        <Link
          href="/catalog"
          className="inline-flex items-center gap-2 h-11 px-5 rounded-control border-2 border-line bg-accent text-accent-on font-display text-sm font-bold shadow-hard-xs hover:opacity-90"
        >
          <PackagePlus size={18} />
          Go to Catalog & Ingest
        </Link>
      </div>
    </div>
  );
}
