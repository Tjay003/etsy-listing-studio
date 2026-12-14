import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));

vi.mock("@/services/worker-token-service", () => ({
  listWorkerTokens: vi.fn(),
  createWorkerToken: vi.fn(),
  revokeWorkerToken: vi.fn(),
}));

import { getApiAuthContext } from "@/lib/api-auth";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@/services/errors";
import {
  listWorkerTokens,
  createWorkerToken,
  revokeWorkerToken,
} from "@/services/worker-token-service";
import {
  GET,
  POST,
} from "@/app/api/workspaces/[workspaceId]/worker-tokens/route";
import { DELETE } from "@/app/api/workspaces/[workspaceId]/worker-tokens/[tokenId]/route";

const mockClient = { from: vi.fn() } as never;
const WORKSPACE_ID = "ws-123";
const TOKEN_ID = "tok-456";

describe("Worker Tokens API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getApiAuthContext).mockResolvedValue({
      client: mockClient,
      user: { id: "user-1", email: "owner@example.com" },
      workspaceId: WORKSPACE_ID,
      activeShopId: "shop-1",
      authMethod: "session",
    });
  });

  describe("GET /api/workspaces/[workspaceId]/worker-tokens", () => {
    it("returns active worker tokens for authorized workspace", async () => {
      const tokens = [
        {
          id: TOKEN_ID,
          workspace_id: WORKSPACE_ID,
          label: "MacBook Pro",
          last_used_at: null,
          revoked_at: null,
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ];
      vi.mocked(listWorkerTokens).mockResolvedValue(tokens);

      const req = new Request(`http://localhost/api/workspaces/${WORKSPACE_ID}/worker-tokens`);
      const res = await GET(req, { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) });
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data).toEqual({ ok: true, tokens });
      expect(getApiAuthContext).toHaveBeenCalledWith(req, WORKSPACE_ID);
      expect(listWorkerTokens).toHaveBeenCalledWith(mockClient, WORKSPACE_ID);
    });

    it("returns 401 when unauthenticated", async () => {
      vi.mocked(getApiAuthContext).mockRejectedValue(
        new UnauthorizedError("Authentication required")
      );

      const req = new Request(`http://localhost/api/workspaces/${WORKSPACE_ID}/worker-tokens`);
      const res = await GET(req, { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) });
      expect(res.status).toBe(401);
    });

    it("returns 403 on workspace mismatch", async () => {
      vi.mocked(getApiAuthContext).mockRejectedValue(
        new ForbiddenError("Unauthorized workspace access")
      );

      const req = new Request("http://localhost/api/workspaces/other-ws/worker-tokens");
      const res = await GET(req, { params: Promise.resolve({ workspaceId: "other-ws" }) });
      expect(res.status).toBe(403);
    });
  });

  describe("POST /api/workspaces/[workspaceId]/worker-tokens", () => {
    it("creates a worker token with custom label and returns rawToken once with 201", async () => {
      const tokenRecord = {
        id: TOKEN_ID,
        workspace_id: WORKSPACE_ID,
        label: "Studio Desktop",
        last_used_at: null,
        revoked_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      };
      vi.mocked(createWorkerToken).mockResolvedValue({
        token: tokenRecord,
        rawToken: "els_wk_secret123",
      });

      const req = new Request(`http://localhost/api/workspaces/${WORKSPACE_ID}/worker-tokens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Studio Desktop" }),
      });
      const res = await POST(req, { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) });
      const data = await res.json();

      expect(res.status).toBe(201);
      expect(data).toEqual({
        ok: true,
        token: tokenRecord,
        rawToken: "els_wk_secret123",
      });
      expect(createWorkerToken).toHaveBeenCalledWith(
        mockClient,
        WORKSPACE_ID,
        "Studio Desktop"
      );
    });

    it("defaults label to 'Local CLI Worker' when omitted", async () => {
      const tokenRecord = {
        id: TOKEN_ID,
        workspace_id: WORKSPACE_ID,
        label: "Local CLI Worker",
        last_used_at: null,
        revoked_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      };
      vi.mocked(createWorkerToken).mockResolvedValue({
        token: tokenRecord,
        rawToken: "els_wk_default",
      });

      const req = new Request(`http://localhost/api/workspaces/${WORKSPACE_ID}/worker-tokens`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const res = await POST(req, { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) });

      expect(res.status).toBe(201);
      expect(createWorkerToken).toHaveBeenCalledWith(
        mockClient,
        WORKSPACE_ID,
        "Local CLI Worker"
      );
    });

    it("returns 403 on workspace mismatch", async () => {
      vi.mocked(getApiAuthContext).mockRejectedValue(
        new ForbiddenError("Unauthorized workspace access")
      );

      const req = new Request("http://localhost/api/workspaces/other-ws/worker-tokens", {
        method: "POST",
        body: JSON.stringify({ label: "Test" }),
      });
      const res = await POST(req, { params: Promise.resolve({ workspaceId: "other-ws" }) });
      expect(res.status).toBe(403);
    });
  });

  describe("DELETE /api/workspaces/[workspaceId]/worker-tokens/[tokenId]", () => {
    it("revokes the worker token and returns ok: true", async () => {
      vi.mocked(revokeWorkerToken).mockResolvedValue({
        id: TOKEN_ID,
        workspace_id: WORKSPACE_ID,
        label: "MacBook Pro",
        last_used_at: null,
        revoked_at: "2026-01-02T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
      });

      const req = new Request(
        `http://localhost/api/workspaces/${WORKSPACE_ID}/worker-tokens/${TOKEN_ID}`,
        { method: "DELETE" }
      );
      const res = await DELETE(req, {
        params: Promise.resolve({ workspaceId: WORKSPACE_ID, tokenId: TOKEN_ID }),
      });
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data).toEqual({ ok: true });
      expect(revokeWorkerToken).toHaveBeenCalledWith(
        mockClient,
        WORKSPACE_ID,
        TOKEN_ID
      );
    });

    it("returns 404 when token is not found or already revoked", async () => {
      vi.mocked(revokeWorkerToken).mockRejectedValue(
        new NotFoundError("Worker token")
      );

      const req = new Request(
        `http://localhost/api/workspaces/${WORKSPACE_ID}/worker-tokens/${TOKEN_ID}`,
        { method: "DELETE" }
      );
      const res = await DELETE(req, {
        params: Promise.resolve({ workspaceId: WORKSPACE_ID, tokenId: TOKEN_ID }),
      });
      expect(res.status).toBe(404);
    });

    it("returns 403 on workspace mismatch", async () => {
      vi.mocked(getApiAuthContext).mockRejectedValue(
        new ForbiddenError("Unauthorized workspace access")
      );

      const req = new Request(
        `http://localhost/api/workspaces/other-ws/worker-tokens/${TOKEN_ID}`,
        { method: "DELETE" }
      );
      const res = await DELETE(req, {
        params: Promise.resolve({ workspaceId: "other-ws", tokenId: TOKEN_ID }),
      });
      expect(res.status).toBe(403);
    });
  });
});
