import crypto from "node:crypto";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  type Db,
} from "./errors";
import {
  resolveWorkerPresence,
  type WorkerPresence,
} from "@/lib/worker-presence";

export const WORKER_TOKEN_PREFIX = "els_wk_";

const SAFE_TOKEN_COLUMNS = "id, workspace_id, label, last_used_at, revoked_at, created_at";

export interface WorkerTokenRecord {
  id: string;
  workspace_id: string;
  label: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface VerifiedWorkerToken {
  workspaceId: string;
  ownerId: string;
  activeShopId: string;
}

export function hashWorkerToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateWorkerToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `${WORKER_TOKEN_PREFIX}${crypto.randomBytes(24).toString("hex")}`;
  return { rawToken, tokenHash: hashWorkerToken(rawToken) };
}

export async function createWorkerToken(
  db: Db,
  workspaceId: string,
  label = "Local CLI Worker"
): Promise<{ token: WorkerTokenRecord; rawToken: string }> {
  const { rawToken, tokenHash } = generateWorkerToken();
  const cleanLabel = label.trim() || "Local CLI Worker";

  const { data, error } = await db
    .from("workspace_worker_tokens")
    .insert({
      workspace_id: workspaceId,
      label: cleanLabel,
      token_hash: tokenHash,
    })
    .select(SAFE_TOKEN_COLUMNS)
    .single();

  if (error || !data) {
    throw new Error(`Failed to create worker token: ${error?.message || "unknown error"}`);
  }

  return { token: data as WorkerTokenRecord, rawToken };
}

export async function listWorkerTokens(
  db: Db,
  workspaceId: string
): Promise<WorkerTokenRecord[]> {
  const { data, error } = await db
    .from("workspace_worker_tokens")
    .select(SAFE_TOKEN_COLUMNS)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to list worker tokens: ${error.message}`);
  }

  return (data || []) as WorkerTokenRecord[];
}

export async function getWorkerPresence(
  db: Db,
  workspaceId: string,
  now: number = Date.now()
): Promise<WorkerPresence> {
  const { data, error } = await db
    .from("workspace_worker_tokens")
    .select("last_used_at, revoked_at")
    .eq("workspace_id", workspaceId)
    .is("revoked_at", null);

  if (error) {
    throw new Error(`Failed to read worker presence: ${error.message}`);
  }

  return resolveWorkerPresence(data || [], now);
}

export async function revokeWorkerToken(
  db: Db,
  workspaceId: string,
  tokenId: string
): Promise<WorkerTokenRecord> {
  const { data, error } = await db
    .from("workspace_worker_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", tokenId)
    .eq("workspace_id", workspaceId)
    .is("revoked_at", null)
    .select(SAFE_TOKEN_COLUMNS)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to revoke worker token: ${error.message}`);
  }
  if (!data) {
    throw new NotFoundError("Worker token");
  }

  return data as WorkerTokenRecord;
}

export async function verifyWorkerToken(
  serviceDb: Db,
  rawToken: string,
  expectedWorkspaceId?: string
): Promise<VerifiedWorkerToken> {
  if (!rawToken.startsWith(WORKER_TOKEN_PREFIX)) {
    throw new UnauthorizedError("Invalid or expired authentication token");
  }

  const tokenHash = hashWorkerToken(rawToken);
  const { data: tokenRow, error: tokenErr } = await serviceDb
    .from("workspace_worker_tokens")
    .select("id, workspace_id, revoked_at")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (tokenErr || !tokenRow) {
    throw new UnauthorizedError("Invalid or expired authentication token");
  }

  if (!expectedWorkspaceId || tokenRow.workspace_id !== expectedWorkspaceId) {
    throw new ForbiddenError("Unauthorized workspace access");
  }

  await serviceDb
    .from("workspace_worker_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", tokenRow.id);

  const { data: workspace, error: wsErr } = await serviceDb
    .from("workspaces")
    .select("id, owner_id")
    .eq("id", tokenRow.workspace_id)
    .maybeSingle();

  if (wsErr || !workspace) {
    throw new NotFoundError("Workspace");
  }

  const { data: shopProfiles } = await serviceDb
    .from("shop_profiles")
    .select("id")
    .eq("workspace_id", tokenRow.workspace_id)
    .order("created_at", { ascending: true })
    .limit(1);

  return {
    workspaceId: tokenRow.workspace_id,
    ownerId: workspace.owner_id,
    activeShopId: shopProfiles?.[0]?.id || "",
  };
}
