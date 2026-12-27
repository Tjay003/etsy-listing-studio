import { Suspense } from "react";
import { requireAppSession } from "@/lib/app-session";
import { RouteLoadingSkeleton } from "../../_components/route-loading-skeleton";
import { loadStudioProductView } from "../_lib/load-studio-view";

export const dynamic = "force-dynamic";

export default function StudioProductPage(props: {
  params: Promise<{ productId: string }>;
}) {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/studio" />}>
      <StudioProductContent params={props.params} />
    </Suspense>
  );
}

async function StudioProductContent(props: {
  params: Promise<{ productId: string }>;
}) {
  const params = await props.params;
  const { db, workspace, shopProfiles, activeShop, wallet } = await requireAppSession();

  return loadStudioProductView({
    db,
    workspace,
    shopProfiles,
    activeShop,
    wallet,
    productId: params.productId,
  });
}
