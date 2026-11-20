import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requireAppSession } from "@/lib/app-session";
import { isBillingEnabled } from "@/lib/feature-flags";
import { actionLabel, creditsSpent, formatDelta } from "@/lib/ledger-format";
import { listLedger, totalAvailableCredits } from "@/services/credit-wallet-service";
import { topUpAction } from "../actions";

const PACKS = [
  { credits: 500, products: 31, featured: false },
  { credits: 2000, products: 125, featured: true },
  { credits: 10000, products: 625, featured: false },
];

const COSTS = [
  ["Scene variant (each)", "4 cr"],
  ["Vision copy, cloud API", "1 cr"],
  ["Vision copy, CLI queue", "0 cr"],
  ["Metadata Cleaner", "0 cr"],
];

const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export default async function CreditsPage() {
  const { db, user, workspace, wallet } = await requireAppSession();

  if (!isBillingEnabled()) {
    return (
      <div className="mx-auto max-w-[800px] space-y-6">
        <div className="card p-6 space-y-4" data-testid="billing-disabled-state">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-[28px] leading-tight">Billing Disabled (Free Mode)</h1>
            <span className="chip border bg-ok-bg text-ok-fg font-mono text-xs font-bold">
              FREE MODE ACTIVE
            </span>
          </div>
          <p className="text-sm text-muted">
            Credit billing and top-up paywalls are currently turned off (<code>BILLING_ENABLED=false</code>). Copywriting and scene generation run without credit balance checks or deductions.
          </p>
          <p className="text-xs text-muted">
            To restore the Credit Wallet, usage ledger, and top-up packages, set <code>BILLING_ENABLED=true</code> in your environment.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link href="/catalog" className="btn-primary inline-flex items-center gap-2">
              Go to Catalog &amp; Ingest <ArrowRight size={14} />
            </Link>
            <Link href="/studio" className="btn-secondary inline-flex items-center gap-2">
              Open Studio
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const ledger = await listLedger(db, workspace.id, 100);
  const total = totalAvailableCredits(wallet);
  const used = Math.max(wallet.monthly_credits_limit - wallet.monthly_credits_remaining, 0);
  const pct = wallet.monthly_credits_limit ? Math.min(100, Math.round((used / wallet.monthly_credits_limit) * 100)) : 0;
  const spent = creditsSpent(ledger);

  // Fetch Operator Usage & Unit Economics metrics
  const [{ count: totalProductsCount }, { data: sceneVariants }, { data: allLedgerEntries }] =
    await Promise.all([
      db
        .from("source_products")
        .select("*", { count: "exact", head: true })
        .eq("workspace_id", workspace.id),
      db
        .from("scene_variants")
        .select("provider")
        .eq("workspace_id", workspace.id),
      db
        .from("credit_ledger")
        .select("action_type, credits_delta, estimated_usd_cost, provider")
        .eq("workspace_id", workspace.id),
    ]);

  const totalProducts = totalProductsCount ?? 0;
  const variants = sceneVariants || [];
  const entries = allLedgerEntries || [];

  const gptScenesCount = variants.filter(
    (s) => s.provider === "openai-gpt-image" || s.provider === "gpt-image-1.5"
  ).length;
  const nanobananaScenesCount = variants.filter(
    (s) => s.provider === "google-nanobanana"
  ).length;

  const usageEntries = entries.filter((e) => e.credits_delta < 0);
  const gptFromLedger = usageEntries.filter(
    (e) =>
      e.action_type === "scene_generation" &&
      (e.provider?.includes("gpt") || e.provider?.includes("openai"))
  ).length;
  const nanobananaFromLedger = usageEntries.filter(
    (e) =>
      e.action_type === "scene_generation" &&
      (e.provider?.includes("nanobanana") || e.provider?.includes("google"))
  ).length;

  const totalGptScenes = Math.max(gptScenesCount, gptFromLedger);
  const totalNanobananaScenes = Math.max(nanobananaScenesCount, nanobananaFromLedger);
  const totalScenes = Math.max(variants.length, totalGptScenes + totalNanobananaScenes);

  const totalCreditsConsumed = usageEntries.reduce(
    (acc, e) => acc + Math.abs(e.credits_delta),
    0
  );
  const totalEstimatedUsdCost = entries.reduce(
    (acc, e) => acc + (Number(e.estimated_usd_cost) || 0),
    0
  );

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <div>
        <h1 className="text-[32px] leading-tight">Credit Wallet</h1>
        <p className="mt-1 text-muted">
          <span data-testid="wallet-total">{total.toLocaleString("en-US")}</span> credits available. Monthly credits are spent first, then top-ups.
        </p>
      </div>

      <section className="grid gap-4 md:grid-cols-3" aria-label="Wallet summary">
        <div className="card p-5">
          <p className="text-sm font-semibold text-muted">Monthly allowance left</p>
          <p className="mt-2 font-display text-[40px] font-bold leading-none">
            <span data-testid="monthly-remaining">{wallet.monthly_credits_remaining.toLocaleString("en-US")}</span>
            <span className="ml-2 font-mono text-sm font-semibold text-muted">/ {wallet.monthly_credits_limit.toLocaleString("en-US")}</span>
          </p>
          <div
            role="progressbar"
            aria-label="Monthly allowance used"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-4 h-4 overflow-hidden rounded-full border bg-bg-2"
          >
            <div className="h-full border-r bg-accent" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-3 text-sm text-muted">{used.toLocaleString("en-US")} used this cycle</p>
        </div>

        <div className="card p-5">
          <p className="text-sm font-semibold text-muted">Top-up balance</p>
          <p className="mt-2 font-display text-[40px] font-bold leading-none" data-testid="topup-balance">
            {wallet.topup_credits_balance.toLocaleString("en-US")}
          </p>
          <span className="chip mt-4 border bg-ok-bg text-ok-fg">NEVER EXPIRES</span>
        </div>

        <div className="card p-5">
          <p className="text-sm font-semibold text-muted">Credits spent (recent)</p>
          <p className="mt-2 font-display text-[40px] font-bold leading-none">{spent.toLocaleString("en-US")}</p>
          <p className="mt-4 text-sm text-muted">CLI-queue copywriting runs at 0 credits.</p>
        </div>
      </section>

      {/* Operator Usage & Unit Economics Summary Card */}
      <section
        className="card p-5 border-2 bg-card shadow-hard-sm"
        aria-label="Operator Usage & Unit Economics Summary"
        data-testid="unit-economics-summary"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <div>
            <h2 className="text-lg font-bold">Operator Usage &amp; Unit Economics Summary</h2>
            <p className="text-xs text-muted">
              Audited production metrics across AI vision copywriting &amp; scene rendering
            </p>
          </div>
          <span className="chip border bg-ink text-bg font-mono text-xs font-bold">
            INVESTOR / ADMIN METRICS
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-control border bg-bg-2 p-3">
            <p className="text-xs font-semibold text-muted">Total Products Processed</p>
            <p className="mt-1 font-display text-2xl font-bold text-ink" data-testid="total-products-processed">
              {totalProducts.toLocaleString("en-US")}
            </p>
            <span className="text-[11px] text-muted">Ingested &amp; cataloged</span>
          </div>

          <div className="rounded-control border bg-bg-2 p-3">
            <p className="text-xs font-semibold text-muted">Scenes by Provider</p>
            <p className="mt-1 font-display text-2xl font-bold text-ink" data-testid="total-scenes-generated">
              {totalScenes.toLocaleString("en-US")}
            </p>
            <div className="mt-1 flex flex-col gap-0.5 text-[11px] font-mono">
              <span className="text-muted">
                gpt-image-1.5: <strong className="text-ink">{totalGptScenes}</strong>
              </span>
              <span className="text-muted">
                google-nanobanana: <strong className="text-ink">{totalNanobananaScenes}</strong>
              </span>
            </div>
          </div>

          <div className="rounded-control border bg-bg-2 p-3">
            <p className="text-xs font-semibold text-muted">Estimated API Cost</p>
            <p className="mt-1 font-display text-2xl font-bold text-ink" data-testid="estimated-api-cost">
              ${totalEstimatedUsdCost.toFixed(4)}
            </p>
            <span className="text-[11px] text-muted">Raw provider API spend</span>
          </div>

          <div className="rounded-control border bg-bg-2 p-3">
            <p className="text-xs font-semibold text-muted">Credits Consumed</p>
            <p className="mt-1 font-display text-2xl font-bold text-accent" data-testid="total-credits-consumed">
              {totalCreditsConsumed.toLocaleString("en-US")} cr
            </p>
            <span className="text-[11px] text-muted">Wallet deductions</span>
          </div>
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
          <div className="rounded-card border border-dashed p-4">
            <h3 className="mb-2 text-sm">What costs credits</h3>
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
