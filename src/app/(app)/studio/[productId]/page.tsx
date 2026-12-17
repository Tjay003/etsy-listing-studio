import { requireAppSession } from "@/lib/app-session";
import { loadStudioProductView } from "../_lib/load-studio-view";

export const dynamic = "force-dynamic";

export default async function StudioProductPage(
  props: {
    params: Promise<{ productId: string }>;
  }
) {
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
