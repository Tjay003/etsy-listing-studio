import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requireAppSession } from "@/lib/app-session";
import { isBillingEnabled } from "@/lib/feature-flags";
import { actionLabel, creditsSpent, formatDelta } from "@/lib/ledger-format";
import { listLedger, totalAvailableCredits } from "@/services/credit-wallet-service";
import { getDiscordConfig } from "@/services/discord-service";
import { topUpAction } from "../actions";
import { RouteLoadingSkeleton } from "../_components/route-loading-skeleton";

export const dynamic = "force-dynamic";

const PACKS = [
  { credits: 500, products: 31, featured: false },
  { credits: 2000, products: 125, featured: true },
  { credits: 10000, products: 625, featured: false },
];

const COSTS = [
  ["Cloud AI copywriting", "Usage-based"],
  ["Cloud AI scene variant", "Usage-based"],
  ["Local CLI worker", "0 cr"],
  ["Metadata Cleaner", "0 cr"],
];

const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export default function CreditsPage() {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/credits" />}>
      <CreditsContent />
    </Suspense>
  );
}

async function CreditsContent() {
  const { db, user, workspace, wallet } = await requireAppSession();
  const billingEnabled = isBillingEnabled();
  const { inviteUrl: discordInviteUrl } = getDiscordConfig();

  const ledger = await listLedger(db, workspace.id, 100);
  const total = totalAvailableCredits(wallet);
  const spent = creditsSpent(ledger);

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <div>
        <h1 className="text-[32px] leading-tight">Credit Wallet</h1>
        <p className="mt-1 text-muted">
          <span data-testid="wallet-total">{total.toLocaleString("en-US")}</span> credits remaining. Cloud AI tasks deduct credits based on usage; Local CLI worker runs at 0 credits.
        </p>
      </div>

      <section className="grid gap-4 md:grid-cols-2" aria-label="Wallet summary">
        <div className="card p-5">
          <p className="text-sm font-semibold text-muted">Credits remaining</p>
          <p className="mt-2 font-display text-[40px] font-bold leading-none" data-testid="topup-balance">
            {total.toLocaleString("en-US")}
          </p>
          <span className="chip mt-4 border bg-ok-bg text-ok-fg">
            {total > 0 ? "CLOUD AI READY" : "0 CREDITS — GRANT OR LOCAL CLI"}
          </span>
        </div>

        <div className="card p-5">
          <p className="text-sm font-semibold text-muted">Credits spent (recent)</p>
          <p className="mt-2 font-display text-[40px] font-bold leading-none">{spent.toLocaleString("en-US")}</p>
          <p className="mt-4 text-sm text-muted">Local CLI-queue copywriting runs at 0 credits.</p>
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <section className="card min-w-0 overflow-hidden" aria-label="Usage ledger">
          <div className="flex items-center gap-3 border-b px-5 py-4">
            <h2 className="text-lg">Usage ledger</h2>
            <span className="mono-head">Immutable · newest first</span>
          </div>
          {/* Mobile Compact List (< sm) */}
          <div className="divide-y divide-hair sm:hidden">
            {ledger.map((e) => (
              <div key={e.id} className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{actionLabel(e)}</span>
                  <span className="mt-0.5 block font-mono text-[11px] text-muted">
                    {when.format(new Date(e.created_at))} ·{" "}
                    {e.operator_id === user.id ? user.email.split("@")[0] : e.operator_id ? "teammate" : "system"}
                    {e.provider ? ` · ${e.provider}` : ""}
                  </span>
                </div>
                <span className={`shrink-0 font-mono text-sm font-semibold ${e.credits_delta > 0 ? "text-ok-fg" : ""}`}>
                  {formatDelta(e.credits_delta)}
                </span>
              </div>
            ))}
          </div>

          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-bg-2">
                <tr className="mono-head">
                  <th className="px-5 py-3 font-semibold">When</th>
                  <th className="px-3 py-3 font-semibold">Operator</th>
                  <th className="px-3 py-3 font-semibold">Action</th>
                  <th className="px-5 py-3 text-right font-semibold">Credits</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((e) => (
                  <tr key={e.id} className="border-t-chip border-hair">
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs">{when.format(new Date(e.created_at))}</td>
                    <td className="px-3 py-3 font-semibold">{e.operator_id === user.id ? user.email.split("@")[0] : e.operator_id ? "teammate" : "system"}</td>
                    <td className="px-3 py-3">
                      <span className="block font-semibold">{actionLabel(e)}</span>
                      {e.provider && <span className="font-mono text-xs text-muted">{e.provider}</span>}
                    </td>
                    <td className={`px-5 py-3 text-right font-mono font-semibold ${e.credits_delta > 0 ? "text-ok-fg" : ""}`}>
                      {formatDelta(e.credits_delta)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <aside id="add-credits" className="space-y-3" aria-label="Add more credits">
          {billingEnabled ? (
            <>
              <h2 className="text-lg">Add more credits</h2>
              {PACKS.map((p) => (
                <form key={p.credits} action={topUpAction}>
                  <input type="hidden" name="credits" value={p.credits} />
                  <button
                    type="submit"
                    className={`card flex w-full items-center justify-between gap-3 p-4 text-left transition-transform active:translate-x-[2px] active:translate-y-[2px] ${p.featured ? "bg-accent text-accent-on" : ""}`}
                  >
                    <span>
                      <span className="font-display text-2xl font-bold">+{p.credits.toLocaleString("en-US")}</span>
                      {p.featured && <span className="chip ml-2 border bg-ink text-bg">MOST PICKED</span>}
                      <span className="block text-sm">about {p.products} products with 4 scenes each</span>
                    </span>
                    <span className="text-right font-mono text-sm font-semibold">
                      [PRICE]
                      <span className="mt-1 flex items-center justify-end gap-1 font-sans font-bold">Buy <ArrowRight size={14} /></span>
                    </span>
                  </button>
                </form>
              ))}
            </>
          ) : (
            <div className="card p-4 space-y-3" data-testid="request-credits-card">
              <h2 className="text-lg">Need more credits?</h2>
              <p className="text-sm text-muted">
                Cloud AI credits are granted manually by an admin. You can also connect your{" "}
                <strong>Local Subscription Worker</strong> in Settings to run unlimited copywriting at 0 credits.
              </p>
              <div className="flex flex-wrap gap-2">
                {discordInviteUrl && (
                  <a
                    href={discordInviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary text-xs inline-flex items-center gap-1.5"
                  >
                    Request Credits on Discord <ArrowRight size={13} />
                  </a>
                )}
                <Link
                  href="/settings#worker-tutorial"
                  className="btn-secondary text-xs inline-flex items-center gap-1.5"
                >
                  Use Local CLI Worker ($0)
                </Link>
              </div>
            </div>
          )}
          <div className="rounded-card border border-dashed p-4">
            <h3 className="mb-2 text-sm">What uses credits</h3>
            <dl className="space-y-1 text-sm">
              {COSTS.map(([k, v]) => (
                <div key={k} className="flex justify-between">
                  <dt>{k}</dt>
                  <dd className="font-mono">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}
