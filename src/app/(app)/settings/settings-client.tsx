"use client";

import { useState, useTransition } from "react";
import { Check, Copy, ExternalLink, KeyRound, Sparkles, Terminal, Trash2, User } from "lucide-react";
import { setCopywritingModeAction } from "@/app/(app)/actions";
import type { UserProfile } from "@/services/user-profile-service";
import type { WorkerTokenRecord } from "@/services/worker-token-service";
import type { Workspace } from "@/services/workspace-service";

interface SettingsClientProps {
  userEmail: string;
  workspace: Workspace;
  profile: UserProfile | null;
  initialTokens: WorkerTokenRecord[];
  discordInviteUrl: string | null;
}

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateFormatter.format(d);
}

export default function SettingsClient({
  userEmail,
  workspace,
  profile,
  initialTokens,
  discordInviteUrl,
}: SettingsClientProps) {
  const [mode, setMode] = useState<Workspace["copywriting_mode"]>(
    workspace.copywriting_mode
  );
  const [isModePending, startModeTransition] = useTransition();
  const [modeSaved, setModeSaved] = useState(false);

  const [tokens, setTokens] = useState<WorkerTokenRecord[]>(
    initialTokens.filter((t) => !t.revoked_at)
  );
  const [label, setLabel] = useState("Local CLI Worker");
  const [isGenerating, setIsGenerating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<"token" | "cmd" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const used = workspace.trial_listings_used ?? 0;
  const limit = workspace.trial_listings_limit ?? 10;
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://your-app.vercel.app";
  const workerCommand = revealedToken
    ? `npx tsx src/cli/worker.ts --api-url=${origin} --workspace=${workspace.id} --token=${revealedToken}`
    : "";

  function handleModeChange(nextMode: Workspace["copywriting_mode"]) {
    if (nextMode === mode || isModePending) return;
    const prevMode = mode;
    setMode(nextMode);
    setModeSaved(false);
    setError(null);
    startModeTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("mode", nextMode);
        await setCopywritingModeAction(fd);
        setModeSaved(true);
        setTimeout(() => setModeSaved(false), 2000);
      } catch (err) {
        setMode(prevMode);
        setError(err instanceof Error ? err.message : "Failed to update execution mode");
      }
    });
  }

  async function handleGenerateToken(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsGenerating(true);
    try {
      const res = await fetch(`/api/workspaces/${workspace.id}/worker-tokens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: label.trim() || "Local CLI Worker" }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to generate worker token");
      }
      setRevealedToken(data.rawToken);
      setTokens((prev) => [data.token, ...prev]);
      setLabel("Local CLI Worker");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate worker token");
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleRevokeToken(tokenId: string) {
    if (!window.confirm("Revoke this worker token? Any running CLI worker using it will stop.")) {
      return;
    }
    setError(null);
    setRevokingId(tokenId);
    try {
      const res = await fetch(
        `/api/workspaces/${workspace.id}/worker-tokens/${tokenId}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to revoke worker token");
      }
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke worker token");
    } finally {
      setRevokingId(null);
    }
  }

  async function copyText(text: string, field: "token" | "cmd") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setError("Clipboard copy failed. Please copy manually.");
    }
  }

  return (
    <div className="mx-auto max-w-[960px] space-y-6">
      <div>
        <h1 className="text-[32px] leading-tight">Workspace Settings</h1>
        <p className="mt-1 text-muted">
          Manage your Discord profile, cloud trial quota, AI execution mode, and local CLI worker tokens.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-control border-2 border-line bg-danger-bg px-4 py-3 text-sm font-semibold text-danger-fg shadow-hard-sm"
        >
          {error}
        </div>
      )}

      {/* 1. Account & Discord Profile */}
      <section className="rounded-card border-2 border-line bg-card p-6 shadow-hard-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <User size={20} />
            <h2 className="text-xl font-bold">Account &amp; Discord Profile</h2>
          </div>
          {discordInviteUrl && (
            <a
              href={discordInviteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary text-xs"
            >
              Join Community Discord <ExternalLink size={14} />
            </a>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="mono-head">Account Email</p>
            <p className="mt-1 font-mono text-sm font-semibold">{userEmail || "Signed-in operator"}</p>
          </div>
          <div>
            <p className="mono-head">Discord Identity</p>
            {profile ? (
              <div className="mt-1.5 flex items-center gap-2.5">
                {profile.discord_avatar_url && (
                  // External Discord CDN avatar URL; skip next/image domain config
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={profile.discord_avatar_url}
                    alt={profile.discord_username ?? "Discord avatar"}
                    className="h-8 w-8 rounded-full border-2 border-line object-cover"
                  />
                )}
                <span className="chip border bg-ok-bg text-ok-fg">
                  @{profile.discord_username ?? profile.discord_id}
                </span>
              </div>
            ) : (
              <p className="mt-1 text-sm text-muted">
                Not linked — Sign in with Discord to sync profile
              </p>
            )}
          </div>
        </div>
      </section>

      {/* 2. Cloud Trial Meter */}
      <section className="rounded-card border-2 border-line bg-card p-6 shadow-hard-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles size={20} />
            <h2 className="text-xl font-bold">Cloud Trial Meter</h2>
          </div>
          <span className="chip border bg-bg-2 text-ink" data-testid="trial-meter-count">
            {used} / {limit} LISTINGS USED
          </span>
        </div>

        <div
          role="progressbar"
          aria-label="Cloud trial listings used"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-4 overflow-hidden rounded-full border-2 border-line bg-bg-2"
        >
          <div
            className="h-full border-r-2 border-line bg-accent transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>

        <p className="text-sm text-muted">
          Every workspace includes <strong>{limit} free Google AI Pro cloud listings</strong>. Once your cloud trial is exhausted, switch to <strong>Local Subscription Worker</strong> below to run unlimited listings using your own Claude or Antigravity CLI subscription.
        </p>
      </section>

      {/* 3. AI Execution Mode Switcher */}
      <section className="rounded-card border-2 border-line bg-card p-6 shadow-hard-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold">AI Execution Mode</h2>
            <p className="mt-1 text-sm text-muted">
              Choose where copywriting and listing generation jobs are processed for this workspace.
            </p>
          </div>
          {modeSaved && (
            <span className="chip border bg-ok-bg text-ok-fg" role="status">
              <Check size={12} /> Saved
            </span>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="AI execution mode">
          <button
            type="button"
            disabled={isModePending}
            aria-pressed={mode === "direct_api"}
            onClick={() => handleModeChange("direct_api")}
            className={`flex flex-col items-start gap-1.5 rounded-control border-2 border-line p-4 text-left shadow-hard-sm transition-colors ${
              mode === "direct_api"
                ? "bg-accent text-accent-on"
                : "bg-card text-ink hover:bg-bg-2"
            }`}
          >
            <span className="font-bold">Cloud Trial</span>
            <span className={`text-xs ${mode === "direct_api" ? "text-accent-on/90" : "text-muted"}`}>
              Runs instantly in the cloud using your {limit} free Google AI Pro listings.
            </span>
          </button>

          <button
            type="button"
            disabled={isModePending}
            aria-pressed={mode === "cli_queue"}
            onClick={() => handleModeChange("cli_queue")}
            className={`flex flex-col items-start gap-1.5 rounded-control border-2 border-line p-4 text-left shadow-hard-sm transition-colors ${
              mode === "cli_queue"
                ? "bg-accent text-accent-on"
                : "bg-card text-ink hover:bg-bg-2"
            }`}
          >
            <span className="font-bold">Local Subscription Worker</span>
            <span className={`text-xs ${mode === "cli_queue" ? "text-accent-on/90" : "text-muted"}`}>
              Queues jobs for your local CLI worker using your own Claude or Antigravity subscription.
            </span>
          </button>
        </div>
      </section>

      {/* 4. Local Worker Tokens */}
      <section className="rounded-card border-2 border-line bg-card p-6 shadow-hard-md space-y-5">
        <div className="flex items-center gap-2">
          <KeyRound size={20} />
          <div>
            <h2 className="text-xl font-bold">Local Worker Tokens</h2>
            <p className="text-sm text-muted">
              Generate scoped <code>els_wk_...</code> tokens to connect your local CLI worker to this workspace.
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerateToken} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="worker-token-label" className="label">
              Token Label
            </label>
            <input
              id="worker-token-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Local CLI Worker"
              className="input"
            />
          </div>
          <button type="submit" disabled={isGenerating} className="btn-primary shrink-0">
            {isGenerating ? "Generating..." : "Generate Worker Token"}
          </button>
        </form>

        {revealedToken && (
          <div
            data-testid="worker-token-reveal"
            className="space-y-3 rounded-control border-2 border-line bg-bg-2 p-4 shadow-hard-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="chip border bg-ok-bg text-ok-fg">
                COPY NOW — SHOWN ONCE ONLY
              </span>
              <button
                type="button"
                onClick={() => copyText(revealedToken, "token")}
                className="btn-secondary min-h-[34px] px-3 py-1 text-xs"
              >
                {copiedField === "token" ? <Check size={14} /> : <Copy size={14} />}
                {copiedField === "token" ? "Copied Token" : "Copy Token"}
              </button>
            </div>

            <pre className="overflow-x-auto rounded-control border border-line bg-card p-3 font-mono text-xs">
              {revealedToken}
            </pre>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="mono-head flex items-center gap-1.5">
                  <Terminal size={13} /> 1-Line Worker Command
                </span>
                <button
                  type="button"
                  onClick={() => copyText(workerCommand, "cmd")}
                  className="btn-secondary min-h-[34px] px-3 py-1 text-xs"
                >
                  {copiedField === "cmd" ? <Check size={14} /> : <Copy size={14} />}
                  {copiedField === "cmd" ? "Copied Command" : "Copy Command"}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-control border border-line bg-card p-3 font-mono text-xs">
                {workerCommand}
              </pre>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <p className="mono-head">Active Tokens ({tokens.length})</p>
          {tokens.length === 0 ? (
            <p className="text-sm text-muted">
              No active worker tokens yet. Generate one above to run a local worker.
            </p>
          ) : (
            <ul className="divide-y divide-line rounded-control border-2 border-line bg-card">
              {tokens.map((tok) => (
                <li
                  key={tok.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div>
                    <p className="font-semibold">{tok.label}</p>
                    <p className="font-mono text-xs text-muted">
                      Created {formatDate(tok.created_at)} · Last used {formatDate(tok.last_used_at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={revokingId === tok.id}
                    onClick={() => handleRevokeToken(tok.id)}
                    className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                  >
                    <Trash2 size={14} />
                    {revokingId === tok.id ? "Revoking..." : "Revoke"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
