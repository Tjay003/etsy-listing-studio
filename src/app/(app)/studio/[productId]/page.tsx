import { requireAppSession } from "@/lib/app-session";
import { loadStudioProductView } from "../_lib/load-studio-view";

export const dynamic = "force-dynamic";

export default async function StudioProductPage({
  params,
}: {
  params: { productId: string };
}) {
  const { db, workspace, activeShop } = await requireAppSession();

  return loadStudioProductView({
    db,
    workspace,
    activeShop,
    productId: params.productId,
  });
}
