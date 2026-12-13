"use client";

import { useState, useTransition } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Maximize2,
  Sparkles,
  Terminal,
  Trash2,
  User,
  X,
} from "lucide-react";
import { setCopywritingModeAction } from "@/app/(app)/actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { OneShotGuide } from "@/components/one-shot-guide";
import { buildStandaloneWorkerScript } from "@/lib/standalone-worker-script";
import type { UserProfile } from "@/services/user-profile-service";
import type { WorkerTokenRecord } from "@/services/worker-token-service";
import type { Workspace } from "@/services/workspace-service";

interface SettingsClientProps {
  userEmail: string;
  workspace: Workspace;
  profile: UserProfile | null;
  initialTokens: WorkerTokenRecord[];
  discordInviteUrl: string | null;
  creditBalance: number;
  billingEnabled: boolean;
  scenesEnabled?: boolean;
  cloudCopyEnabled?: boolean;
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
  creditBalance,
  billingEnabled,
  scenesEnabled = true,
  cloudCopyEnabled = true,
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
  const [revokeTargetId, setRevokeTargetId] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<"token" | "cmd" | "prereq" | null>(null);
  const [commandMode, setCommandMode] = useState<"standalone" | "repo">("standalone");
  const [tutorialOpen, setTutorialOpen] = useState<boolean>(true);
  const [cliProviderTab, setCliProviderTab] = useState<"agy" | "claude">("agy");
  const [osTab, setOsTab] = useState<"windows" | "unix">("windows");
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    title: string;
    caption: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://your-app.vercel.app";
  const standaloneCommand = revealedToken
    ? osTab === "windows"
      ? `cd "$HOME\\Downloads"; node etsy-worker.mjs --api-url=${origin} --workspace=${workspace.id} --token=${revealedToken}`
      : `cd ~/Downloads && node etsy-worker.mjs --api-url=${origin} --workspace=${workspace.id} --token=${revealedToken}`
    : "";
  const repoCommand = revealedToken
    ? `npx tsx src/cli/worker.ts --api-url=${origin} --workspace=${workspace.id} --token=${revealedToken}`
    : "";
  const workerCommand = commandMode === "standalone" ? standaloneCommand : repoCommand;

  const prereqCommand =
    cliProviderTab === "agy"
      ? osTab === "windows"
        ? "node -v; agy --version"
        : "node -v && agy --version"
      : osTab === "windows"
      ? "node -v; claude --version"
      : "node -v && claude --version";

  function handleDownloadWorkerScript() {
    const content = buildStandaloneWorkerScript({
      apiUrl: origin,
      workspaceId: workspace.id,
      token: revealedToken || undefined,
    });
    const blob = new Blob([content], { type: "text/javascript;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "etsy-worker.mjs";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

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

  async function copyText(text: string, field: "token" | "cmd" | "prereq") {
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
          Manage your Discord profile, Credit Wallet, AI execution mode, and local CLI worker tokens.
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

      {/* 2. Cloud Credit Balance */}
      <section className="rounded-card border-2 border-line bg-card p-6 shadow-hard-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles size={20} />
            <h2 className="text-xl font-bold">Cloud Credit Balance</h2>
          </div>
          <span
            className={`chip border font-mono font-bold ${
              creditBalance > 0
                ? "bg-ok-bg text-ok-fg"
                : "bg-bg-2 text-ink"
            }`}
            data-testid="credit-balance-count"
          >
            {creditBalance.toLocaleString("en-US")} CREDITS REMAINING
          </span>
        </div>

        <p className="text-sm text-muted">
          Cloud AI actions deduct usage-based credits proportional to each task. Your{" "}
          <strong>Local Subscription Worker</strong> runs unlimited listings at{" "}
          <strong>0 credits</strong> using your own Claude or Antigravity CLI subscription.
        </p>

        {creditBalance <= 0 && (
          <div
            className="rounded-control border-2 border-line bg-bg-2 p-4 flex flex-wrap items-center justify-between gap-3"
            data-testid="zero-credit-guidance"
          >
            <div className="space-y-1">
              <p className="text-sm font-bold text-ink">
                0 credits remaining for Cloud AI
              </p>
              <p className="text-xs text-muted">
                {billingEnabled
                  ? "Top up your Credit Wallet or switch to Local Subscription Worker below."
                  : "Request a Credit Grant from an admin to unlock Cloud AI, or connect your free Local Subscription Worker below."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!billingEnabled && discordInviteUrl && (
                <a
                  href={discordInviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary text-xs"
                >
                  Request Credits on Discord
                </a>
              )}
              {billingEnabled && (
                <a href="/credits#add-credits" className="btn-primary text-xs">
                  Add Credits
                </a>
              )}
            </div>
          </div>
        )}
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
            <span className="font-bold">Cloud AI (Credits)</span>
            <span className={`text-xs ${mode === "direct_api" ? "text-accent-on/90" : "text-muted"}`}>
              Runs instantly in the cloud using your workspace Credit Wallet.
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

      {/* 3b. How to One-Shot Catalog Products */}
      <section id="oneshot-guide" data-testid="settings-oneshot-guide">
        <OneShotGuide
          surface="settings"
          defaultMode={
            mode === "direct_api"
              ? scenesEnabled
                ? "cloud"
                : cloudCopyEnabled
                ? "cloud-prompts"
                : "flow"
              : "flow"
          }
          scenesEnabled={scenesEnabled}
          cloudCopyEnabled={cloudCopyEnabled}
        />
      </section>

      {/* 4. Local Worker Tokens */}
      <section
        id="worker-tokens"
        className="rounded-card border-2 border-line bg-card p-6 shadow-hard-md space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound size={20} />
            <div>
              <h2 className="text-xl font-bold">Local Worker Tokens</h2>
              <p className="text-sm text-muted">
                Generate scoped <code>els_wk_...</code> tokens to connect your local CLI worker to this workspace.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="download-worker-script"
            onClick={handleDownloadWorkerScript}
            className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-xs shrink-0"
          >
            <Download size={14} /> Download etsy-worker.mjs (1-Time Helper)
          </button>
        </div>

        <p
          data-testid="worker-update-notice"
          className="rounded-control border-2 border-line bg-warn-bg p-3 text-xs text-warn-fg"
        >
          <strong>Worker updated:</strong> older <code>etsy-worker.mjs</code> files are now blocked for safety
          and get no jobs. If you downloaded the worker before, download it again and restart it.
        </p>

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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="chip border bg-ok-bg text-ok-fg">
                COPY NOW — SHOWN ONCE ONLY
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadWorkerScript}
                  className="btn-secondary min-h-[34px] px-3 py-1 text-xs"
                >
                  <Download size={14} /> Download etsy-worker.mjs
                </button>
                <button
                  type="button"
                  onClick={() => copyText(revealedToken, "token")}
                  className="btn-secondary min-h-[34px] px-3 py-1 text-xs"
                >
                  {copiedField === "token" ? <Check size={14} /> : <Copy size={14} />}
                  {copiedField === "token" ? "Copied Token" : "Copy Token"}
                </button>
              </div>
            </div>

            <div
              data-testid="worker-token-save-warning"
              className="flex items-start gap-2.5 rounded-control border-2 border-line bg-warn-bg p-3 text-xs text-warn-fg"
            >
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
              <div className="space-y-0.5">
                <p className="font-display font-bold">
                  Save this token somewhere safe right now
                </p>
                <p className="leading-relaxed">
                  Paste it into a password manager (Bitwarden, 1Password,
                  Apple/Google Passwords) or a private note. We only keep a
                  scrambled copy, so once you refresh or leave this page you
                  can&apos;t see it again. If you lose it, revoke it below and
                  generate a new one. Never share it or post it in Discord:
                  anyone with it can run jobs on your workspace.
                </p>
              </div>
            </div>

            <pre className="overflow-x-auto rounded-control border border-line bg-card p-3 font-mono text-xs">
              {revealedToken}
            </pre>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mono-head flex items-center gap-1.5">
                    <Terminal size={13} /> 1-Line Worker Command
                  </span>
                  <div className="inline-flex rounded-control border-2 border-line bg-card overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setCommandMode("standalone")}
                      className={`px-2.5 py-1 text-[11px] font-bold transition-colors ${
                        commandMode === "standalone"
                          ? "bg-accent text-accent-on"
                          : "bg-card text-ink hover:bg-bg-2"
                      }`}
                    >
                      Website User (etsy-worker.mjs)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCommandMode("repo")}
                      className={`border-l-2 border-line px-2.5 py-1 text-[11px] font-bold transition-colors ${
                        commandMode === "repo"
                          ? "bg-accent text-accent-on"
                          : "bg-card text-ink hover:bg-bg-2"
                      }`}
                    >
                      Repo Dev (npx tsx)
                    </button>
                  </div>
                </div>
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
                    onClick={() => setRevokeTargetId(tok.id)}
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

      {/* 5. Built-in Visual Tutorial: How to Set Up Your Local CLI Worker */}
      <section
        id="worker-tutorial"
        data-testid="worker-setup-tutorial"
        className="rounded-card border-2 border-line bg-card p-6 shadow-hard-md space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BookOpen size={20} className="shrink-0" />
            <div>
              <h2 className="text-xl font-bold">
                How to Set Up Your Local CLI Worker (Step-by-Step Guide)
              </h2>
              <p className="text-sm text-muted">
                One-time setup to run unlimited $0 listings using your own Antigravity (<code>agy</code>) or Claude CLI subscription.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="worker-tutorial-toggle"
            aria-expanded={tutorialOpen}
            onClick={() => setTutorialOpen((prev) => !prev)}
            className="btn-secondary min-h-[36px] px-3 py-1.5 text-xs shrink-0"
          >
            {tutorialOpen ? (
              <>
                <ChevronUp size={14} /> Hide Guide
              </>
            ) : (
              <>
                <ChevronDown size={14} /> Show Guide
              </>
            )}
          </button>
        </div>

        {tutorialOpen && (
          <div className="space-y-6">
            {/* Plain-English Bridge Callout */}
            <div className="rounded-control border-2 border-line bg-bg-2 p-4 text-sm space-y-1.5">
              <p className="font-bold">
                One-time setup — you never download files per listing
              </p>
              <p className="text-muted">
                Think of <code>etsy-worker.mjs</code> as a tiny live bridge between this website and the AI CLI on your computer. Once it is running in your terminal, simply click <strong>Regenerate vision copy</strong> or <strong>Recommend I2I Prompts</strong> anywhere in the app and your local AI handles it automatically at $0 API cost.
              </p>
            </div>

            {/* Prerequisite Bar */}
            <div className="rounded-control border-2 border-line bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="mono-head">Before You Start — First-Time Computer Setup</p>
                  <p className="text-xs text-muted mt-0.5">
                    Complete these 3 quick checks once so your computer can run <code>etsy-worker.mjs</code>.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Provider Tabs */}
                  <div className="inline-flex rounded-control border-2 border-line bg-bg-2 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setCliProviderTab("agy")}
                      className={`px-3 py-1.5 text-xs font-bold transition-colors ${
                        cliProviderTab === "agy"
                          ? "bg-accent text-accent-on"
                          : "text-ink hover:bg-card"
                      }`}
                    >
                      Antigravity (agy)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCliProviderTab("claude")}
                      className={`border-l-2 border-line px-3 py-1.5 text-xs font-bold transition-colors ${
                        cliProviderTab === "claude"
                          ? "bg-accent text-accent-on"
                          : "text-ink hover:bg-card"
                      }`}
                    >
                      Claude (claude)
                    </button>
                  </div>

                  {/* OS Tabs */}
                  <div className="inline-flex rounded-control border-2 border-line bg-bg-2 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setOsTab("windows")}
                      className={`px-3 py-1.5 text-xs font-bold transition-colors ${
                        osTab === "windows"
                          ? "bg-ink text-bg"
                          : "text-ink hover:bg-card"
                      }`}
                    >
                      Windows (PowerShell)
                    </button>
                    <button
                      type="button"
                      onClick={() => setOsTab("unix")}
                      className={`border-l-2 border-line px-3 py-1.5 text-xs font-bold transition-colors ${
                        osTab === "unix"
                          ? "bg-ink text-bg"
                          : "text-ink hover:bg-card"
                      }`}
                    >
                      macOS / Linux
                    </button>
                  </div>
                </div>
              </div>

              <ol className="grid gap-2 sm:grid-cols-3 text-xs">
                <li className="rounded-control border border-line bg-bg-2 p-2.5 space-y-1">
                  <p className="font-bold">1. Install Node.js (v18+)</p>
                  <p className="text-muted">
                    <code>etsy-worker.mjs</code> runs on Node.js. If not installed yet, download the LTS installer and restart your terminal.
                  </p>
                  <a
                    href="https://nodejs.org"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-accent underline"
                  >
                    Download Node.js LTS <ExternalLink size={11} />
                  </a>
                </li>
                <li className="rounded-control border border-line bg-bg-2 p-2.5 space-y-1">
                  <p className="font-bold">2. Sign In to Your AI CLI</p>
                  <p className="text-muted">
                    Make sure <code>{cliProviderTab === "agy" ? "agy" : "claude"}</code> is installed and signed in to your subscription on this computer.
                  </p>
                </li>
                <li className="rounded-control border border-line bg-bg-2 p-2.5 space-y-1">
                  <p className="font-bold">3. Verify in {osTab === "windows" ? "PowerShell" : "Terminal"}</p>
                  <p className="text-muted">
                    {osTab === "windows"
                      ? "Press the Windows key, type PowerShell, press Enter, then paste the check command below."
                      : "Press Cmd + Space, type Terminal, press Enter, then paste the check command below."}
                  </p>
                </li>
              </ol>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-bg-2 px-3 py-2">
                <code className="font-mono text-xs">{prereqCommand}</code>
                <button
                  type="button"
                  onClick={() => copyText(prereqCommand, "prereq")}
                  className="btn-secondary min-h-[30px] px-2.5 py-1 text-xs"
                >
                  {copiedField === "prereq" ? <Check size={13} /> : <Copy size={13} />}
                  {copiedField === "prereq" ? "Copied" : "Copy Check"}
                </button>
              </div>
              <p className="text-xs text-muted">
                {cliProviderTab === "agy"
                  ? "Both commands should print a version number (for example, v20.x.x). Tip: When both agy and claude are installed, the worker tries Antigravity (agy) first and falls back to claude automatically."
                  : "Both commands should print a version number (for example, v20.x.x). Tip: Want to force Claude only? Add --provider=claude to the end of your 1-line worker command."}
              </p>
            </div>

            {/* 4 Step Cards with Real Screenshots */}
            <div className="grid gap-5 md:grid-cols-2">
              {/* Step 1 */}
              <article className="flex flex-col justify-between rounded-control border-2 border-line bg-bg p-4 shadow-hard-sm space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-line bg-accent text-xs font-bold text-accent-on">
                      1
                    </span>
                    <h3 className="font-bold text-base">
                      Switch to Local Subscription Worker
                    </h3>
                  </div>
                  <p className="text-xs text-muted">
                    In <strong>AI Execution Mode</strong> above, select <strong>Local Subscription Worker</strong> so new jobs wait in your workspace queue instead of using cloud credits from your Credit Wallet.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setLightboxImage({
                      src: "/tutorial/step-1-execution-mode.png?v=2",
                      title: "Step 1 — Switch to Local Subscription Worker",
                      caption:
                        "Select Local Subscription Worker in the AI Execution Mode card.",
                    })
                  }
                  className="group relative flex items-center justify-center overflow-hidden rounded-control border-2 border-line bg-bg-2 p-2 text-left cursor-pointer"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/tutorial/step-1-execution-mode.png?v=2"
                    alt="AI Execution Mode set to Local Subscription Worker"
                    className="w-full h-auto max-h-64 object-contain rounded-[6px] transition-transform group-hover:scale-[1.01]"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-control border border-line bg-card/95 px-2 py-1 font-mono text-[10px] font-bold">
                    <Maximize2 size={11} /> Zoom
                  </span>
                </button>
              </article>

              {/* Step 2 */}
              <article className="flex flex-col justify-between rounded-control border-2 border-line bg-bg p-4 shadow-hard-sm space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-line bg-accent text-xs font-bold text-accent-on">
                        2
                      </span>
                      <h3 className="font-bold text-base">
                        Generate Token &amp; Save Helper to Downloads
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadWorkerScript}
                      className="btn-secondary min-h-[28px] px-2.5 py-0.5 text-[11px]"
                    >
                      <Download size={12} /> etsy-worker.mjs
                    </button>
                  </div>
                  <p className="text-xs text-muted">
                    Click <strong>Generate Worker Token</strong> above, then click <strong>Download etsy-worker.mjs</strong> (it saves into your <code>Downloads</code> folder with your token &amp; workspace baked in) and click <strong>Copy Command</strong>. Because browsers cannot auto-detect custom save folders, the 1-line command starts with <code>{osTab === "windows" ? 'cd "$HOME\\Downloads"' : "cd ~/Downloads"}</code>; if you move the file elsewhere, just <code>cd</code> to that folder first.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setLightboxImage({
                      src: "/tutorial/step-2-generate-token.png?v=2",
                      title: "Step 2 — Generate Token & Download etsy-worker.mjs",
                      caption:
                        "Copy your 1-line worker command and download etsy-worker.mjs once.",
                    })
                  }
                  className="group relative flex items-center justify-center overflow-hidden rounded-control border-2 border-line bg-bg-2 p-2 text-left cursor-pointer"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/tutorial/step-2-generate-token.png?v=2"
                    alt="Generate Worker Token and 1-Line Worker Command reveal panel"
                    className="w-full h-auto max-h-64 object-contain rounded-[6px] transition-transform group-hover:scale-[1.01]"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-control border border-line bg-card/95 px-2 py-1 font-mono text-[10px] font-bold">
                    <Maximize2 size={11} /> Zoom
                  </span>
                </button>
              </article>

              {/* Step 3 */}
              <article className="flex flex-col justify-between rounded-control border-2 border-line bg-bg p-4 shadow-hard-sm space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-line bg-accent text-xs font-bold text-accent-on">
                      3
                    </span>
                    <h3 className="font-bold text-base">
                      Open {osTab === "windows" ? "PowerShell" : "Terminal"}, Paste &amp; Run
                    </h3>
                  </div>
                  <p className="text-xs text-muted">
                    Open {osTab === "windows" ? "PowerShell" : "Terminal"}, paste the 1-line command (it auto-jumps into <code>Downloads</code>), and press <strong>Enter</strong>. Already inside your <code>Downloads</code> folder? Running <code>node etsy-worker.mjs</code> alone also works if you downloaded it after generating your token. Leave the window open in the background.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setLightboxImage({
                      src: "/tutorial/step-3-terminal-running.png?v=2",
                      title: "Step 3 — Worker Connected in Terminal",
                      caption:
                        "Once started, the worker polls your workspace every 5 seconds and runs your local AI CLI automatically.",
                    })
                  }
                  className="group relative flex items-center justify-center overflow-hidden rounded-control border-2 border-line bg-bg-2 p-2 text-left cursor-pointer"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/tutorial/step-3-terminal-running.png?v=2"
                    alt="Terminal showing etsy-worker.mjs connected and completing a job"
                    className="w-full h-auto max-h-64 object-contain rounded-[6px] transition-transform group-hover:scale-[1.01]"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-control border border-line bg-card/95 px-2 py-1 font-mono text-[10px] font-bold">
                    <Maximize2 size={11} /> Zoom
                  </span>
                </button>
              </article>

              {/* Step 4 */}
              <article className="flex flex-col justify-between rounded-control border-2 border-line bg-bg p-4 shadow-hard-sm space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-line bg-accent text-xs font-bold text-accent-on">
                      4
                    </span>
                    <h3 className="font-bold text-base">
                      Generate Unlimited Listings in Studio
                    </h3>
                  </div>
                  <p className="text-xs text-muted">
                    Head to <strong>Catalog</strong> or <strong>Studio</strong> and click <strong>Regenerate vision copy</strong> or <strong>Recommend I2I Prompts</strong>. Live progress streams straight to your browser (typically 25–60 seconds per listing while your local AI inspects the 48-tile contact sheet at $0 API cost).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setLightboxImage({
                      src: "/tutorial/step-4-studio-live.png?v=2",
                      title: "Step 4 — Live CLI Progress in Studio",
                      caption:
                        "Your local worker streams progress and saves finished Etsy copy directly into Studio.",
                    })
                  }
                  className="group relative flex items-center justify-center overflow-hidden rounded-control border-2 border-line bg-bg-2 p-2 text-left cursor-pointer"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/tutorial/step-4-studio-live.png?v=2"
                    alt="Studio Copywriter showing live CLI queue and generated draft"
                    className="w-full h-auto max-h-64 object-contain rounded-[6px] transition-transform group-hover:scale-[1.01]"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-control border border-line bg-card/95 px-2 py-1 font-mono text-[10px] font-bold">
                    <Maximize2 size={11} /> Zoom
                  </span>
                </button>
              </article>
            </div>
          </div>
        )}
      </section>

      {/* Lightbox Modal for Tutorial Screenshots */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="w-full max-w-4xl rounded-card border-2 border-line bg-card p-4 shadow-hard-lg space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-base">{lightboxImage.title}</h3>
                <p className="text-xs text-muted">{lightboxImage.caption}</p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close screenshot preview"
                className="btn-secondary min-h-[34px] px-2.5 py-1 text-xs"
              >
                <X size={15} /> Close
              </button>
            </div>
            <div className="overflow-hidden rounded-control border-2 border-line bg-bg">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxImage.src}
                alt={lightboxImage.title}
                className="w-full max-h-[75vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={revokeTargetId !== null}
        title="Revoke worker token?"
        description="Revoke this worker token? Any running CLI worker using it will stop."
        confirmLabel="Revoke"
        tone="danger"
        onCancel={() => setRevokeTargetId(null)}
        onConfirm={() => {
          if (!revokeTargetId) return;
          const tokenId = revokeTargetId;
          setRevokeTargetId(null);
          void handleRevokeToken(tokenId);
        }}
      />
    </div>
  );
}
