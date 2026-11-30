import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { ForbiddenError, UnauthorizedError } from "@/services/errors";
import { ACTIVE_SHOP_COOKIE } from "@/lib/app-session";
import { getActiveContext } from "@/services/workspace-service";
import {
  verifyWorkerToken,
  WORKER_TOKEN_PREFIX,
} from "@/services/worker-token-service";

export const SHOP_PROFILE_HEADER = "x-shop-profile-id";

export interface ApiAuthContext {
  client: SupabaseClient;
  user: { id: string; email: string };
  workspaceId: string;
  activeShopId: string;
  authMethod: "session" | "worker_token";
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

      const serviceClient = createClient(supabaseUrl, serviceKey, {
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

    const client = createClient(supabaseUrl, anonKey, {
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
    // selected Shop Profile in a header instead.
    const requestedShopId = request.headers.get(SHOP_PROFILE_HEADER)?.trim();
    let activeShop: (typeof ctx.shopProfiles)[number] | undefined = ctx.shopProfiles[0];
    if (requestedShopId) {
      activeShop = ctx.shopProfiles.find((s) => s.id === requestedShopId);
      if (!activeShop) {
        throw new ForbiddenError("Shop profile not found in this workspace");
      }
    }

    return {
      client,
      user: { id: data.user.id, email: data.user.email ?? "" },
      workspaceId: ctx.workspace.id,
      activeShopId: activeShop?.id || "",
      authMethod: "session",
    };
  }

  // Cookie-based authentication fallback
  const db = createSupabaseServerClient();
  const { data, error } = await db.auth.getUser();

  if (error || !data.user) {
    throw new UnauthorizedError("Authentication required");
  }

  const ctx = await getActiveContext(db);
  if (expectedWorkspaceId && ctx.workspace.id !== expectedWorkspaceId) {
    throw new ForbiddenError("Unauthorized workspace access");
  }

  const cookieId = cookies().get(ACTIVE_SHOP_COOKIE)?.value;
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
