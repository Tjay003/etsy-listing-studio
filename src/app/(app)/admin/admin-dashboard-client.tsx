"use client";

import { useRef, useState } from "react";
import {
  Coins,
  HardDrive,
  History,
  Loader2,
  Search,
  Shield,
  Sparkles,
  X,
} from "lucide-react";
import { actionLabel, formatDelta } from "@/lib/ledger-format";
import { formatGb, formatStorage, storagePercent } from "@/lib/storage-format";
import type {
  AdminSummary,
  AdminWorkspaceRow,
} from "@/services/admin-credits-service";
import type { LedgerEntry } from "@/services/credit-wallet-service";

interface AdminDashboardClientProps {
  adminEmail: string;
  initialSummary: AdminSummary;
  initialWorkspaces: AdminWorkspaceRow[];
  initialTotal: number;
  pageSize: number;
}

const PRESET_GRANTS = [250, 500, 1000] as const;
const SEARCH_DEBOUNCE_MS = 300;

const dateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateTimeFormatter.format(d);
}

const relativeTimeFormatter = new Intl.RelativeTimeFormat("en-US", {
  numeric: "auto",
});

function formatRelativeTime(iso: string): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return iso;
  const minutes = Math.round((ms - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return relativeTimeFormatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relativeTimeFormatter.format(hours, "hour");
  return relativeTimeFormatter.format(Math.round(hours / 24), "day");
}

/** Status token for a storage percentage: warn at 90%, danger at 100%. */
function storageToneClass(pct: number): string {
  if (pct >= 100) return "text-danger-fg";
  if (pct >= 90) return "text-warn-fg";
  return "";
}

export default function AdminDashboardClient({
  adminEmail,
  initialSummary,
  initialWorkspaces,
  initialTotal,
  pageSize,
}: AdminDashboardClientProps) {
  const [summary, setSummary] = useState<AdminSummary>(initialSummary);
  const [workspaces, setWorkspaces] =
    useState<AdminWorkspaceRow[]>(initialWorkspaces);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(initialTotal);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Only the newest request may update the table. */
  const latestRequest = useRef(0);

  // Grant / Adjust Modal state
  const [adjustTarget, setAdjustTarget] = useState<AdminWorkspaceRow | null>(
    null
  );
  const [deltaInput, setDeltaInput] = useState<string>("1000");
  const [reasonInput, setReasonInput] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  // Ledger Drawer state
  const [ledgerTarget, setLedgerTarget] = useState<AdminWorkspaceRow | null>(
    null
  );
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const pageStart = (page - 1) * pageSize;

  async function loadPage(query: string, nextPage: number) {
    const request = ++latestRequest.current;
    setListLoading(true);
    setListError(null);
    try {
      const params = new URLSearchParams({ q: query, page: String(nextPage), pageSize: String(pageSize) });
      const res = await fetch(`/api/admin/workspaces?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load workspaces");
      if (request !== latestRequest.current) return;
      // The last page can disappear when workspaces are deleted.
      if (data.workspaces.length === 0 && nextPage > 1) return loadPage(query, 1);
      setWorkspaces(data.workspaces);
      setTotal(data.total);
      setPage(nextPage);
      setListLoading(false);
    } catch (err: unknown) {
      if (request !== latestRequest.current) return;
      setListError(err instanceof Error ? err.message : "Failed to load workspaces");
      setListLoading(false);
    }
  }

  function handleSearch(query: string) {
    setSearch(query);
    setListLoading(true);
    latestRequest.current++;
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => loadPage(query, 1), SEARCH_DEBOUNCE_MS);
  }

  const budgetPct =
    summary.monthlyBudgetUsd > 0
      ? Math.min(
          100,
          Math.round((summary.monthlyUsdSpent / summary.monthlyBudgetUsd) * 100)
        )
      : 0;

  const bucketPct = Math.min(
    100,
    storagePercent(summary.bucketBytesUsed, summary.bucketMaxBytes)
  );

  function openAdjustModal(ws: AdminWorkspaceRow) {
    setAdjustTarget(ws);
    setDeltaInput("1000");
    setReasonInput("");
    setAdjustError(null);
  }

  async function handleAdjustSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;

    const creditsDelta = Number(deltaInput);
    const reason = reasonInput.trim();
    if (!Number.isInteger(creditsDelta) || creditsDelta === 0) {
      setAdjustError("Enter a non-zero whole number of credits.");
      return;
    }
    if (!reason) {
      setAdjustError("A reason note is required for the audit ledger.");
      return;
    }

    setIsSubmitting(true);
    setAdjustError(null);
    try {
      const res = await fetch(
        `/api/admin/workspaces/${adjustTarget.workspaceId}/credits`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ creditsDelta, reason }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to adjust credits");
      }

      const nextCredits = Number(data.creditsRemaining);
      const appliedDelta = Number(data.result?.applied_delta ?? creditsDelta);

      setWorkspaces((prev) =>
        prev.map((w) =>
          w.workspaceId === adjustTarget.workspaceId
            ? {
                ...w,
                creditsRemaining: nextCredits,
                lastActivityAt: new Date().toISOString(),
              }
            : w
        )
      );
      setSummary((prev) => ({
        ...prev,
        totalCreditsOutstanding: prev.totalCreditsOutstanding + appliedDelta,
      }));
      setAdjustTarget(null);
    } catch (err: unknown) {
      setAdjustError(
        err instanceof Error ? err.message : "Failed to adjust credits"
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function openLedgerDrawer(ws: AdminWorkspaceRow) {
    setLedgerTarget(ws);
    setLedgerEntries([]);
    setLedgerError(null);
    setLedgerLoading(true);
    try {
      const res = await fetch(
        `/api/admin/workspaces/${ws.workspaceId}/ledger`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load ledger");
      }
      setLedgerEntries(data.entries ?? []);
    } catch (err: unknown) {
      setLedgerError(
        err instanceof Error ? err.message : "Failed to load ledger"
      );
    } finally {
      setLedgerLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Shield size={22} />
            <h1 className="text-[30px] leading-tight">Platform Admin</h1>
          </div>
          <p className="mt-1 text-sm text-muted">
            Signed in as <span className="font-mono font-semibold">{adminEmail}</span> · Monitor monthly API burn and issue manual Credit Grants.
          </p>
        </div>
      </div>

      {/* Top Summary Bar */}
      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Monthly API summary">
        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-muted">Monthly API Spend</p>
            <span className="font-mono text-xs font-bold text-muted">
              {budgetPct}% of budget
            </span>
          </div>
          <p className="font-display text-[32px] font-bold leading-none" data-testid="admin-monthly-usd">
            ${summary.monthlyUsdSpent.toFixed(2)}
            <span className="ml-2 font-mono text-sm font-semibold text-muted">
              / ${summary.monthlyBudgetUsd.toFixed(2)}
            </span>
          </p>
          <div
            role="progressbar"
            aria-label="Monthly API budget used"
            aria-valuenow={budgetPct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-3 overflow-hidden rounded-full border-2 border-line bg-bg-2"
          >
            <div
              className="h-full border-r-2 border-line bg-accent transition-all"
              style={{ width: `${budgetPct}%` }}
            />
          </div>
        </div>

        <div className="card p-5 space-y-2">
          <div className="flex items-center gap-2 text-muted">
            <Coins size={16} />
            <p className="text-sm font-semibold">Total Credits Outstanding</p>
          </div>
          <p className="font-display text-[36px] font-bold leading-none" data-testid="admin-total-credits">
            {summary.totalCreditsOutstanding.toLocaleString("en-US")}
          </p>
          <p className="text-xs text-muted">Across {summary.workspaceCount.toLocaleString("en-US")} workspaces</p>
        </div>

        <div className="card p-5 space-y-2">
          <div className="flex items-center gap-2 text-muted">
            <Sparkles size={16} />
            <p className="text-sm font-semibold">Cloud Runs This Month</p>
          </div>
          <p className="font-display text-[36px] font-bold leading-none" data-testid="admin-monthly-runs">
            {summary.monthlyCloudRuns.toLocaleString("en-US")}
          </p>
          <p className="text-xs text-muted">Copywriting + cloud scene calls</p>
        </div>

        <div className="card p-5 space-y-3" data-testid="admin-bucket-storage">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-muted">
              <HardDrive size={16} />
              <p className="text-sm font-semibold">Bucket Storage</p>
            </div>
            <span className="font-mono text-xs font-bold text-muted">
              {bucketPct}% used
            </span>
          </div>
          <p className="font-display text-[32px] font-bold leading-none">
            {formatStorage(summary.bucketBytesUsed)}
            <span className="ml-2 font-mono text-sm font-semibold text-muted">
              / {formatGb(summary.bucketMaxBytes)} GB
            </span>
          </p>
          <div
            role="progressbar"
            aria-label="Bucket storage used"
            aria-valuenow={bucketPct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-3 overflow-hidden rounded-full border-2 border-line bg-bg-2"
          >
            <div
              className="h-full border-r-2 border-line bg-accent transition-all"
              style={{ width: `${bucketPct}%` }}
            />
          </div>
          <p className="font-mono text-xs text-muted">
            {summary.bucketObjectCount.toLocaleString("en-US")} /{" "}
            {summary.bucketMaxObjects.toLocaleString("en-US")} objects
          </p>
          <p className="text-xs text-muted" suppressHydrationWarning>
            {summary.storageReconciledAt
              ? `Last reconciled ${formatRelativeTime(summary.storageReconciledAt)}`
              : "Not reconciled yet"}
          </p>
        </div>
      </section>

      {/* Searchable Workspace Table */}
      <section className="card overflow-hidden" aria-label="Workspace credit balances">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
          <h2 className="text-lg font-bold">Workspaces</h2>
          <div className="relative w-full sm:w-80">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Search email, Discord, or workspace..."
              aria-label="Search workspaces"
              className="w-full rounded-control border-2 border-line bg-bg py-2 pl-9 pr-3 text-sm text-ink placeholder:text-muted focus-ring"
            />
          </div>
        </div>

        {listError && (
          <p role="alert" className="border-b bg-danger-bg px-5 py-3 text-sm font-semibold text-danger-fg">
            {listError}
          </p>
        )}

        <div className="overflow-x-auto" aria-busy={listLoading}>
          <table className={`w-full text-left text-sm ${listLoading ? "opacity-60" : ""}`}>
            <thead className="bg-bg-2">
              <tr className="mono-head">
                <th className="px-5 py-3 font-semibold">Operator</th>
                <th className="px-3 py-3 font-semibold">Workspace</th>
                <th className="px-3 py-3 text-right font-semibold">Credits</th>
                <th className="px-3 py-3 text-right font-semibold">Storage</th>
                <th className="px-3 py-3 text-right font-semibold">Cloud Runs</th>
                <th className="px-3 py-3 text-right font-semibold">Est. USD</th>
                <th className="px-3 py-3 font-semibold">Last Active</th>
                <th className="px-5 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {workspaces.length === 0 ? (
                <tr>
                  <td colSpan={8}className="px-5 py-8 text-center text-muted">
                    No matching workspaces found.
                  </td>
                </tr>
              ) : (
                workspaces.map((ws) => (
                  <tr key={ws.workspaceId} className="border-t-chip border-hair">
                    <td className="px-5 py-3">
                      <div className="font-semibold text-ink">
                        {ws.discordUsername ? `@${ws.discordUsername}` : ws.ownerEmail ?? "Unknown"}
                      </div>
                      {ws.discordUsername && ws.ownerEmail && (
                        <div className="font-mono text-xs text-muted">{ws.ownerEmail}</div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-medium">{ws.workspaceName}</td>
                    <td className="px-3 py-3 text-right font-mono font-bold">
                      {ws.creditsRemaining.toLocaleString("en-US")}
                    </td>
                    <StorageCell
                      bytesUsed={ws.storageBytesUsed}
                      quotaBytes={summary.workspaceQuotaBytes}
                    />
                    <td className="px-3 py-3 text-right font-mono">
                      {ws.totalCloudRuns.toLocaleString("en-US")}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-muted">
                      ${ws.totalUsdSpent.toFixed(4)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-muted">
                      {formatDateTime(ws.lastActivityAt)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openAdjustModal(ws)}
                          className="btn-primary text-xs py-1.5 px-3"
                        >
                          Grant / Adjust
                        </button>
                        <button
                          type="button"
                          onClick={() => openLedgerDrawer(ws)}
                          className="btn-secondary text-xs py-1.5 px-3 inline-flex items-center gap-1"
                        >
                          <History size={13} /> Ledger
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {total > pageSize && (
          <nav
            aria-label="Workspaces pagination"
            className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3 text-sm"
          >
            <span className="font-mono text-xs text-muted">
              {pageStart + 1}–{pageStart + workspaces.length} of{" "}
              {total.toLocaleString("en-US")}
            </span>
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={() => loadPage(search, page - 1)}
                disabled={listLoading || page === 1}
                className="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50"
              >
                Previous
              </button>
              <span className="font-mono text-xs">
                Page {page} / {pageCount}
              </span>
              <button
                type="button"
                onClick={() => loadPage(search, page + 1)}
                disabled={listLoading || page >= pageCount}
                className="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </nav>
        )}
      </section>

      {/* Grant / Adjust Credits Modal */}
      {adjustTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Grant or adjust credits"
        >
          <div className="card w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold">Grant / Adjust Credits</h3>
                <p className="text-xs text-muted">
                  {adjustTarget.workspaceName} ({adjustTarget.ownerEmail ?? adjustTarget.discordUsername ?? adjustTarget.workspaceId})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                aria-label="Close modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-control border-2 border-line bg-card hover:bg-bg-2"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleAdjustSubmit} className="space-y-4">
              <div className="space-y-2">
                <span className="block text-xs font-bold uppercase tracking-wider text-muted">
                  Quick Presets
                </span>
                <div className="flex flex-wrap gap-2">
                  {PRESET_GRANTS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setDeltaInput(String(amt))}
                      className={`rounded-control border-2 border-line px-3 py-1.5 font-mono text-xs font-bold ${
                        deltaInput === String(amt)
                          ? "bg-accent text-accent-on"
                          : "bg-bg-2 text-ink hover:bg-card"
                      }`}
                    >
                      +{amt.toLocaleString("en-US")}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-muted">
                  Credits Delta (positive to grant, negative to deduct)
                </span>
                <input
                  type="number"
                  step={1}
                  value={deltaInput}
                  onChange={(e) => setDeltaInput(e.target.value)}
                  className="w-full rounded-control border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
                  required
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-muted">
                  Reason (required for audit ledger)
                </span>
                <input
                  type="text"
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  placeholder="e.g. Beta tester starter grant"
                  className="w-full rounded-control border-2 border-line bg-bg px-3 py-2 text-sm"
                  required
                />
              </label>

              {adjustError && (
                <p className="rounded-control border border-line bg-danger-bg px-3 py-2 text-xs font-semibold text-danger-fg">
                  {adjustError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="btn-secondary text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="btn-primary text-sm inline-flex items-center gap-2"
                >
                  {isSubmitting && <Loader2 size={14} className="animate-spin" />}
                  Apply Adjustment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Per-Workspace Ledger Drawer */}
      {ledgerTarget && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace credit ledger"
        >
          <div className="flex h-full w-full max-w-xl flex-col border-l-2 border-line bg-card shadow-hard-lg">
            <div className="flex items-center justify-between border-b-2 border-line px-5 py-4">
              <div>
                <h3 className="text-lg font-bold">
                  Ledger: {ledgerTarget.workspaceName}
                </h3>
                <p className="font-mono text-xs text-muted">
                  {ledgerTarget.creditsRemaining.toLocaleString("en-US")} credits remaining
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLedgerTarget(null)}
                aria-label="Close ledger drawer"
                className="inline-flex h-8 w-8 items-center justify-center rounded-control border-2 border-line bg-bg hover:bg-bg-2"
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {ledgerLoading ? (
                <div className="flex items-center justify-center py-12 text-muted">
                  <Loader2 size={20} className="animate-spin" />
                </div>
              ) : ledgerError ? (
                <p className="text-sm text-danger-fg">{ledgerError}</p>
              ) : ledgerEntries.length === 0 ? (
                <p className="text-sm text-muted">No ledger entries yet.</p>
              ) : (
                <div className="divide-y divide-hair">
                  {ledgerEntries.map((entry) => {
                    const reason =
                      typeof entry.metadata?.reason === "string"
                        ? entry.metadata.reason
                        : null;
                    return (
                      <div key={entry.id} className="py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-sm font-semibold">
                            {actionLabel(entry)}
                          </div>
                          <div className="font-mono text-[11px] text-muted">
                            {formatDateTime(entry.created_at)}
                            {entry.provider ? ` · ${entry.provider}` : ""}
                          </div>
                          {reason && (
                            <div className="text-xs text-muted">
                              Reason: {reason}
                            </div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`font-mono text-sm font-bold ${
                              entry.credits_delta > 0 ? "text-ok-fg" : ""
                            }`}
                          >
                            {formatDelta(entry.credits_delta)} cr
                          </div>
                          <div className="font-mono text-[11px] text-muted">
                            ${Number(entry.estimated_usd_cost ?? 0).toFixed(4)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StorageCell({
  bytesUsed,
  quotaBytes,
}: {
  bytesUsed: number;
  quotaBytes: number;
}) {
  const pct = storagePercent(bytesUsed, quotaBytes);
  const tone = storageToneClass(pct);
  return (
    <td
      className={`whitespace-nowrap px-3 py-3 text-right font-mono ${tone}`}
      data-testid="admin-storage-cell"
      aria-label={`Storage used: ${formatStorage(bytesUsed)} of ${formatGb(quotaBytes)} GB (${pct}%)`}
    >
      <span className={tone ? "font-bold" : ""}>
        {formatGb(bytesUsed)} / {formatGb(quotaBytes)} GB
      </span>
      <span className={`ml-1.5 text-xs ${tone || "text-muted"}`}>{pct}%</span>
    </td>
  );
}
