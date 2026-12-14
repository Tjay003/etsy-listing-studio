import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockGetUser = vi.fn();
const mockServiceFrom = vi.fn();
const mockListUsers = vi.fn();
const mockRpc = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => ({
    auth: { getUser: mockGetUser },
  }),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: mockServiceFrom,
    rpc: mockRpc,
    auth: { admin: { listUsers: mockListUsers } },
  }),
}));

import {
  getMonthlyApiBudgetUsd,
  isPlatformAdminEmail,
  requirePlatformAdmin,
} from "@/lib/admin-auth";
import { GET as getSummary } from "@/app/api/admin/summary/route";
import { GET as getWorkspaces } from "@/app/api/admin/workspaces/route";
import { POST as postCredits } from "@/app/api/admin/workspaces/[workspaceId]/credits/route";
import { GET as getLedger } from "@/app/api/admin/workspaces/[workspaceId]/ledger/route";

describe("platform admin auth and routes", () => {
  const savedAdmins = process.env.PLATFORM_ADMIN_EMAILS;
  const savedBudget = process.env.MONTHLY_API_BUDGET_USD;
  const savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const savedKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PLATFORM_ADMIN_EMAILS = "Admin@Studio.local, founder@etsy.dev";
    process.env.MONTHLY_API_BUDGET_USD = "10";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret";
  });

  afterEach(() => {
    if (savedAdmins === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = savedAdmins;
    if (savedBudget === undefined) delete process.env.MONTHLY_API_BUDGET_USD;
    else process.env.MONTHLY_API_BUDGET_USD = savedBudget;
    if (savedUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl;
    if (savedKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = savedKey;
  });

  it("matches PLATFORM_ADMIN_EMAILS case-insensitively and defaults budget to 10", () => {
    expect(isPlatformAdminEmail("admin@studio.local")).toBe(true);
    expect(isPlatformAdminEmail("FOUNDER@ETSY.DEV")).toBe(true);
    expect(isPlatformAdminEmail("operator@studio.local")).toBe(false);
    expect(isPlatformAdminEmail(null)).toBe(false);
    delete process.env.MONTHLY_API_BUDGET_USD;
    expect(getMonthlyApiBudgetUsd()).toBe(10);
  });

  it("rejects unauthenticated requests with 401 and non-admin operators with 403", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    const unauth = await getSummary();
    expect(unauth.status).toBe(401);

    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "u-op", email: "operator@studio.local" } },
      error: null,
    });
    const forbidden = await getSummary();
    expect(forbidden.status).toBe(403);
  });

  it("returns monthly USD spend and credits summary for Platform Admin", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "u-adm", email: "admin@studio.local" } },
      error: null,
    });

    mockServiceFrom.mockImplementation((table: string) => {
      if (table === "credit_wallets") {
        return {
          select: async () => ({
            data: [
              { monthly_credits_remaining: 0, topup_credits_balance: 1000 },
              { monthly_credits_remaining: 0, topup_credits_balance: 250 },
            ],
            error: null,
          }),
        };
      }
      if (table === "credit_ledger") {
        return {
          select: () => ({
            gte: async () => ({
              data: [
                { action_type: "vision_copywriting", estimated_usd_cost: 0.005 },
                { action_type: "scene_generation", estimated_usd_cost: 0.041 },
                { action_type: "admin_adjustment", estimated_usd_cost: 0 },
              ],
              error: null,
            }),
          }),
        };
      }
      if (table === "workspace_storage_usage") {
        return {
          select: () => ({
            order: () => ({
              range: async () => ({
                data: [
                  { bytes_used: "1610612736", object_count: 40, reconciled_at: "2026-12-01T03:00:00Z" },
                  { bytes_used: 1024, object_count: 2, reconciled_at: "2026-12-02T03:00:00Z" },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    });

    const res = await getSummary();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.summary.monthlyUsdSpent).toBeCloseTo(0.046, 4);
    expect(json.summary.monthlyBudgetUsd).toBe(10);
    expect(json.summary.totalCreditsOutstanding).toBe(1250);
    expect(json.summary.monthlyCloudRuns).toBe(2);
    expect(json.summary.bucketBytesUsed).toBe(1610612736 + 1024);
    expect(json.summary.bucketObjectCount).toBe(42);
    expect(json.summary.storageReconciledAt).toBe("2026-12-02T03:00:00Z");
    expect(json.summary.workspaceQuotaBytes).toBe(2 * 1024 ** 3);
    expect(json.summary.bucketMaxBytes).toBe(8 * 1024 ** 3);
    expect(json.summary.bucketMaxObjects).toBe(25_000);
  });

  it("filters searchable workspaces by email, discord username, or workspace name", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "u-adm", email: "admin@studio.local" } },
      error: null,
    });

    mockListUsers.mockResolvedValueOnce({
      data: {
        users: [
          { id: "u-1", email: "alice@shop.com" },
          { id: "u-2", email: "bob@shop.com" },
        ],
      },
      error: null,
    });

    mockServiceFrom.mockImplementation((table: string) => {
      if (table === "workspaces") {
        return {
          select: () => ({
            order: async () => ({
              data: [
                { id: "ws-1", name: "Alice Craft", owner_id: "u-1", created_at: "2026-11-20T00:00:00Z" },
                { id: "ws-2", name: "Bob Decor", owner_id: "u-2", created_at: "2026-11-21T00:00:00Z" },
              ],
              error: null,
            }),
          }),
        };
      }
      if (table === "credit_wallets") {
        return {
          select: async () => ({
            data: [
              { workspace_id: "ws-1", monthly_credits_remaining: 0, topup_credits_balance: 500 },
              { workspace_id: "ws-2", monthly_credits_remaining: 0, topup_credits_balance: 0 },
            ],
            error: null,
          }),
        };
      }
      if (table === "user_profiles") {
        return {
          select: async () => ({
            data: [
              { user_id: "u-1", discord_username: "alice#1234", discord_avatar_url: null },
            ],
            error: null,
          }),
        };
      }
      if (table === "credit_ledger") {
        return {
          select: async () => ({
            data: [
              {
                workspace_id: "ws-1",
                action_type: "vision_copywriting",
                estimated_usd_cost: 0.008,
                created_at: "2026-11-22T00:00:00Z",
              },
            ],
            error: null,
          }),
        };
      }
      if (table === "workspace_storage_usage") {
        return {
          select: () => ({
            order: () => ({
              range: async () => ({
                data: [
                  { workspace_id: "ws-1", bytes_used: "1610612736", object_count: 40, reconciled_at: null },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    });

    const res = await getWorkspaces(
      new Request("https://app.local/api/admin/workspaces?q=alice%231234")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.workspaces).toHaveLength(1);
    expect(json.workspaces[0]).toMatchObject({
      workspaceId: "ws-1",
      ownerEmail: "alice@shop.com",
      discordUsername: "alice#1234",
      creditsRemaining: 500,
      totalCloudRuns: 1,
      storageBytesUsed: 1610612736,
      storageObjectCount: 40,
      storageReconciledAt: null,
    });

    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "u-adm", email: "admin@studio.local" } },
      error: null,
    });
    mockListUsers.mockResolvedValueOnce({ data: { users: [] }, error: null });
    const all = await getWorkspaces(new Request("https://app.local/api/admin/workspaces"));
    expect(all.status).toBe(200);
    const allJson = await all.json();
    const bob = allJson.workspaces.find(
      (w: { workspaceId: string }) => w.workspaceId === "ws-2"
    );
    expect(bob).toMatchObject({
      storageBytesUsed: 0,
      storageObjectCount: 0,
      storageReconciledAt: null,
    });
  });

  it("validates grant/deduct mutations and forwards valid requests to admin_adjust_credits", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "u-adm", email: "admin@studio.local" } },
      error: null,
    });

    const badDelta = await postCredits(
      new Request("https://app.local/api/admin/workspaces/ws-1/credits", {
        method: "POST",
        body: JSON.stringify({ creditsDelta: 0, reason: "test" }),
      }),
      { params: Promise.resolve({ workspaceId: "ws-1" }) }
    );
    expect(badDelta.status).toBe(400);

    const missingReason = await postCredits(
      new Request("https://app.local/api/admin/workspaces/ws-1/credits", {
        method: "POST",
        body: JSON.stringify({ creditsDelta: 1000, reason: "   " }),
      }),
      { params: Promise.resolve({ workspaceId: "ws-1" }) }
    );
    expect(missingReason.status).toBe(400);

    mockRpc.mockResolvedValueOnce({
      data: [
        {
          monthly_credits_remaining: 0,
          topup_credits_balance: 1000,
          applied_delta: 1000,
          ledger_id: "led-1",
        },
      ],
      error: null,
    });

    const ok = await postCredits(
      new Request("https://app.local/api/admin/workspaces/ws-1/credits", {
        method: "POST",
        body: JSON.stringify({ creditsDelta: 1000, reason: "Beta tester $1 grant" }),
      }),
      { params: Promise.resolve({ workspaceId: "ws-1" }) }
    );
    expect(ok.status).toBe(200);
    const okJson = await ok.json();
    expect(okJson.creditsRemaining).toBe(1000);
    expect(mockRpc).toHaveBeenCalledWith("admin_adjust_credits", {
      p_workspace_id: "ws-1",
      p_credits_delta: 1000,
      p_reason: "Beta tester $1 grant",
      p_admin_email: "admin@studio.local",
      p_metadata: {},
    });
  });

  it("returns immutable workspace ledger entries for Platform Admin", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "u-adm", email: "admin@studio.local" } },
      error: null,
    });

    mockServiceFrom.mockReturnValueOnce({
      select: () => ({
        eq: () => ({
          order: () => ({
            order: () => ({
              limit: async () => ({
                data: [
                  {
                    id: "led-1",
                    workspace_id: "ws-1",
                    action_type: "admin_adjustment",
                    credits_delta: 1000,
                    estimated_usd_cost: 0,
                    metadata: { reason: "Beta grant" },
                    created_at: "2026-11-24T00:00:00Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      }),
    });

    const res = await getLedger(
      new Request("https://app.local/api/admin/workspaces/ws-1/ledger"),
      { params: Promise.resolve({ workspaceId: "ws-1" }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.entries).toHaveLength(1);
    expect(json.entries[0].action_type).toBe("admin_adjustment");
    await expect(requirePlatformAdmin()).resolves.toMatchObject({
      email: "admin@studio.local",
    });
  });
});
