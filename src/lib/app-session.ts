import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getActiveContext, type Workspace } from "@/services/workspace-service";
import type { ShopProfile } from "@/services/shop-profile-service";
import { getWallet, type CreditWallet } from "@/services/credit-wallet-service";

export const ACTIVE_SHOP_COOKIE = "active_shop_id";

export interface AppSession {
  db: ReturnType<typeof createSupabaseServerClient>;
  user: { id: string; email: string };
  workspace: Workspace;
  shopProfiles: ShopProfile[];
  activeShop: ShopProfile;
  wallet: CreditWallet;
}

/** Loads (and on first login provisions) the signed-in operator's workspace context. */
export async function requireAppSession(): Promise<AppSession> {
  const db = createSupabaseServerClient();
  const { data } = await db.auth.getUser();
  if (!data.user) redirect("/sign-in");

  const { workspace, shopProfiles } = await getActiveContext(db);
  const wallet = await getWallet(db, workspace.id);
  const cookieId = cookies().get(ACTIVE_SHOP_COOKIE)?.value;
  const activeShop = shopProfiles.find((s) => s.id === cookieId) ?? shopProfiles[0];

  return { db, user: { id: data.user.id, email: data.user.email ?? "" }, workspace, shopProfiles, activeShop, wallet };
}
