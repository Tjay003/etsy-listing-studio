import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { Database } from "@/lib/database.types";
import { ForbiddenError, UnauthorizedError } from "@/services/errors";
import { ACTIVE_SHOP_COOKIE } from "@/lib/app-session";
import { getActiveContext } from "@/services/workspace-service";
import {
  verifyWorkerToken,
  WORKER_TOKEN_PREFIX,
} from "@/services/worker-token-service";

export const SHOP_PROFILE_HEADER = "x-shop-profile-id";

export interface ApiAuthContext {
  client: SupabaseClient<Database>;
  user: { id: string; email: string };
  workspaceId: string;
  activeShopId: string;
  authMethod: "session" | "worker_token";
}

/**
 * Cheap session check for hot read paths (e.g. stored images): verifies the
 * JWT with getClaims() like the middleware, without loading the active
 * workspace or shops. Returns a client acting as the user, so RLS and
 * `auth.uid()`-based RPCs (is_workspace_member) apply. Worker tokens are refused.
 */
export async function getVerifiedSessionClient(request: Request): Promise<SupabaseClient<Database>> {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token.startsWith(WORKER_TOKEN_PREFIX)) {
      throw new ForbiddenError("Unauthorized: worker token not permitted for this endpoint");
    }
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) throw new Error("Supabase configuration missing");
    const client = createClient<Database>(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data, error } = await client.auth.getClaims(token);
    if (error || !data?.claims?.sub) {
      throw new UnauthorizedError("Invalid or expired authentication token");
    }
    return client;
  }

  const db = await createSupabaseServerClient();
  const { data, error } = await db.auth.getClaims();
  if (error || !data?.claims?.sub) throw new UnauthorizedError("Authentication required");
  return db;
}

export async function getApiAuthContext(
  request: Request,
  expectedWorkspaceId?: string,
  options?: { allowWorkerToken?: boolean }
): Promise<ApiAuthContext> {
  const authHeader = request.headers.get("authorization");

  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;

    if (token.startsWith(WORKER_TOKEN_PREFIX)) {
      if (!options?.allowWorkerToken) {
        throw new ForbiddenError("Unauthorized: worker token not permitted for this endpoint");
      }

      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceKey) {
        throw new Error("Supabase configuration missing");
      }

      const serviceClient = createClient<Database>(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const verified = await verifyWorkerToken(
        serviceClient,
        token,
        expectedWorkspaceId
      );

      return {
        client: serviceClient,
        user: { id: verified.ownerId, email: "worker@workspace.local" },
        workspaceId: verified.workspaceId,
        activeShopId: verified.activeShopId,
        authMethod: "worker_token",
      };
    }

    const anonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !anonKey) {
      throw new Error("Supabase configuration missing");
    }

    const client = createClient<Database>(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });

    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) {
      throw new UnauthorizedError("Invalid or expired authentication token");
    }

    const ctx = await getActiveContext(client);
    if (expectedWorkspaceId && ctx.workspace.id !== expectedWorkspaceId) {
      throw new ForbiddenError("Unauthorized workspace access");
    }

    // Bearer callers (the extension) have no shop cookie; they name their
    // selected Shop Profile in a header instead. An id that is not one of this
    // workspace's shops (stale after a delete, or foreign) falls back to the
    // first shop, the same way an unknown shop cookie does.
    const requestedShopId = request.headers.get(SHOP_PROFILE_HEADER)?.trim();
    const activeShop =
      (requestedShopId && ctx.shopProfiles.find((s) => s.id === requestedShopId)) ||
      ctx.shopProfiles[0];

    return {
      client,
      user: { id: data.user.id, email: data.user.email ?? "" },
      workspaceId: ctx.workspace.id,
      activeShopId: activeShop?.id || "",
      authMethod: "session",
    };
  }

  // Cookie-based authentication fallback
  const db = await createSupabaseServerClient();
  const { data, error } = await db.auth.getUser();

  if (error || !data.user) {
    throw new UnauthorizedError("Authentication required");
  }

  const ctx = await getActiveContext(db);
  if (expectedWorkspaceId && ctx.workspace.id !== expectedWorkspaceId) {
    throw new ForbiddenError("Unauthorized workspace access");
  }

  const cookieId = (await cookies()).get(ACTIVE_SHOP_COOKIE)?.value;
  const activeShop =
    ctx.shopProfiles.find((s) => s.id === cookieId) || ctx.shopProfiles[0];

  return {
    client: db,
    user: { id: data.user.id, email: data.user.email ?? "" },
    workspaceId: ctx.workspace.id,
    activeShopId: activeShop?.id || "",
    authMethod: "session",
  };
}
