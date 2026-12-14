import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getActiveContext, type Workspace } from "@/services/workspace-service";
import type { ShopProfile } from "@/services/shop-profile-service";
import { getWallet, type CreditWallet } from "@/services/credit-wallet-service";

export const ACTIVE_SHOP_COOKIE = "active_shop_id";

export interface AppSession {
  db: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  user: { id: string; email: string };
  workspace: Workspace;
  shopProfiles: ShopProfile[];
  activeShop: ShopProfile;
  wallet: CreditWallet;
}

/** Loads (and on first login provisions) the signed-in operator's workspace context, memoized per request. */
const memoize =
  typeof cache === "function"
    ? cache
    : <T extends (...args: never[]) => unknown>(fn: T) => fn;

export const requireAppSession = memoize(async (): Promise<AppSession> => {
  const db = await createSupabaseServerClient();
  const { data: sessionData } = await db.auth.getSession();
  let user = sessionData.session?.user ?? null;
  if (!user) {
    const { data } = await db.auth.getUser();
    user = data.user ?? null;
  }
  if (!user) redirect("/sign-in");

  const [{ workspace, shopProfiles }, walletsRes] = await Promise.all([
    getActiveContext(db),
    db.from("credit_wallets").select("*"),
  ]);

  const matchedWallet = (walletsRes.data || []).find(
    (w) => w.workspace_id === workspace.id
  ) as CreditWallet | undefined;
  const wallet = matchedWallet ?? (await getWallet(db, workspace.id));

  const cookieId = (await cookies()).get(ACTIVE_SHOP_COOKIE)?.value;
  const activeShop = shopProfiles.find((s) => s.id === cookieId) ?? shopProfiles[0];

  return { db, user: { id: user.id, email: user.email ?? "" }, workspace, shopProfiles, activeShop, wallet };
});
