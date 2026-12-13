import { type Db, NotFoundError } from "./errors";
import { listShopProfiles, type ShopProfile } from "./shop-profile-service";

export interface Workspace {
  id: string;
  name: string;
  owner_id: string;
  copywriting_mode: "cli_queue" | "direct_api";
  trial_listings_used?: number;
  trial_listings_limit?: number;
  created_at: string;
}

export interface ActiveContext {
  workspace: Workspace;
  shopProfiles: ShopProfile[];
}

/** First-login provisioning: idempotently creates Workspace, default Shop Profile and Credit Wallet. */
export async function ensureWorkspace(db: Db): Promise<{ workspaceId: string }> {
  const { data, error } = await db.rpc("ensure_workspace");
  if (error) throw new Error(error.message);
  return { workspaceId: data as string };
}

/** Switches the workspace-level Copywriting Engine Adapter mode (owner only, enforced by RLS). */
export async function setCopywritingMode(db: Db, workspaceId: string, mode: Workspace["copywriting_mode"]) {
  const { data, error } = await db
    .from("workspaces")
    .update({ copywriting_mode: mode })
    .eq("id", workspaceId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new NotFoundError("Workspace");
}

/** The signed-in operator's workspace plus its Shop Profiles. Provisions on first call. */
export async function getActiveContext(db: Db): Promise<ActiveContext> {
  // Fast path: query workspace + shop profiles in parallel without calling ensure_workspace RPC.
  const [wsRes, shopsRes] = await Promise.all([
    db.from("workspaces").select("*").order("id", { ascending: true }).limit(1).maybeSingle(),
    db.from("shop_profiles").select("*").order("created_at", { ascending: true }),
  ]);

  if (wsRes.data && !wsRes.error && !shopsRes.error) {
    const workspace = wsRes.data as Workspace;
    const shopProfiles = (shopsRes.data || []).filter(
      (s) => s.workspace_id === workspace.id
    ) as unknown as ShopProfile[];
    if (shopProfiles.length > 0) {
      return { workspace, shopProfiles };
    }
  }

  // Slow path: first-ever login provisioning via ensure_workspace RPC.
  const { workspaceId } = await ensureWorkspace(db);
  const [{ data, error }, shopProfiles] = await Promise.all([
    db.from("workspaces").select("*").eq("id", workspaceId).maybeSingle(),
    listShopProfiles(db, workspaceId),
  ]);
  if (error) throw new Error(error.message);
  if (!data) throw new NotFoundError("Workspace");
  return { workspace: data as Workspace, shopProfiles };
}
