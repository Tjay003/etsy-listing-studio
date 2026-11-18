import Link from "next/link";
import { Zap } from "lucide-react";
import { requireAppSession } from "@/lib/app-session";
import { isBillingEnabled } from "@/lib/feature-flags";
import { totalAvailableCredits } from "@/services/credit-wallet-service";
import NavLinks from "./_components/nav-links";
import ShopSwitcher from "./_components/shop-switcher";
import ExtensionStatusDot from "./_components/extension-status-dot";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";

export const dynamic = "force-dynamic";

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, workspace, shopProfiles, activeShop, wallet } = await requireAppSession();
  const billingEnabled = isBillingEnabled();
  const total = totalAvailableCredits(wallet);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[var(--sidebar-w)_1fr]">
      <aside className="flex flex-col gap-4 border-b bg-bg-2 p-4 lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-3">
          <Link href="/catalog" className="inline-flex items-center">
            <BrandLogo className="h-9" priority />
          </Link>
          <div className="lg:hidden">
            <ThemeToggle />
          </div>
        </div>
        <div className="card flex items-center gap-3 p-3" data-testid="workspace-switcher">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-control bg-ink font-display text-sm font-bold text-bg">
            {initials(workspace.name)}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold">{workspace.name}</span>
            <span className="block text-xs text-muted">Workspace ?? Owner</span>
          </span>
        </div>
        <div className="mono-head hidden lg:block">Studio</div>
        <NavLinks billingEnabled={billingEnabled} />
      </aside>

      <div className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-bg px-4 py-3 sm:px-8">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-semibold text-muted">{workspace.name}</span>
            <span aria-hidden className="text-muted">/</span>
            <ShopSwitcher shops={shopProfiles} activeId={activeShop.id} />
          </div>
          <div className="flex items-center gap-3">
            <ExtensionStatusDot />
            {billingEnabled && (
              <div className="flex overflow-hidden rounded-control border shadow-hard-sm" data-testid="credit-pill">
                <span className="flex items-center gap-2 bg-card px-3 py-2 font-mono text-sm font-semibold">
                  <Zap size={16} aria-hidden />
                  <span data-testid="credit-total">{total.toLocaleString("en-US")}</span> left
                </span>
                <Link href="/credits#add-credits" className="border-l bg-accent px-3 py-2 text-sm font-bold text-accent-on">
                  Top up
                </Link>
              </div>
            )}
            <span className="hidden text-sm text-muted sm:inline" title={user.email}>{user.email}</span>
            <ThemeToggle />
            <form action="/auth/sign-out" method="post">
              <button type="submit" className="btn-secondary min-h-[38px]">Sign out</button>
            </form>
          </div>
        </header>
        <main className="p-4 sm:p-8">{children}</main>
      </div>
    </div>
  );
}
