"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PanelLeftClose, PanelLeftOpen, Zap } from "lucide-react";
import NavLinks from "./nav-links";
import ShopSwitcher from "./shop-switcher";
import ExtensionStatusDot from "./extension-status-dot";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";

interface ShopItem {
  id: string;
  shop_name: string;
}

interface AppShellProps {
  workspaceName: string;
  userEmail: string;
  shopProfiles: ShopItem[];
  activeShopId: string;
  billingEnabled: boolean;
  creditTotal: number;
  children: React.ReactNode;
}

const STORAGE_KEY = "etsy_studio_sidebar_collapsed";

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export default function AppShell({
  workspaceName,
  userEmail,
  shopProfiles,
  activeShopId,
  billingEnabled,
  creditTotal,
  children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === "true") {
        setCollapsed(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  return (
    <div
      className={`min-h-screen transition-[grid-template-columns] duration-150 ${
        collapsed
          ? "lg:grid lg:grid-cols-[var(--rail-w)_1fr]"
          : "lg:grid lg:grid-cols-[var(--sidebar-w)_1fr]"
      }`}
    >
      <aside
        className={`flex flex-col gap-4 border-b bg-bg-2 lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r ${
          collapsed ? "p-3 lg:items-center" : "p-4"
        }`}
      >
        <div
          className={`flex items-center gap-2 ${
            collapsed ? "justify-between lg:justify-center" : "justify-between"
          }`}
        >
          <Link
            href="/catalog"
            className="inline-flex items-center"
            title="Listing Studio"
          >
            {collapsed ? (
              <span className="grid h-10 w-10 place-items-center rounded-control border-2 border-line bg-accent font-display text-sm font-bold text-accent-on shadow-hard-sm">
                LS
              </span>
            ) : (
              <BrandLogo className="h-9" priority />
            )}
          </Link>
          <div className="flex items-center gap-2 lg:hidden">
            <ThemeToggle />
          </div>
        </div>

        {!collapsed ? (
          <div
            className="card flex items-center gap-3 p-3"
            data-testid="workspace-switcher"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-control bg-ink font-display text-sm font-bold text-bg">
              {initials(workspaceName)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold">
                {workspaceName}
              </span>
              <span className="block text-xs text-muted">Workspace · Owner</span>
            </span>
          </div>
        ) : (
          <div
            className="hidden lg:grid h-10 w-10 shrink-0 place-items-center rounded-control border-2 border-line bg-ink font-display text-xs font-bold text-bg"
            title={`${workspaceName} · Owner`}
            data-testid="workspace-switcher"
          >
            {initials(workspaceName)}
          </div>
        )}

        {!collapsed && <div className="mono-head hidden lg:block">Studio</div>}
        <NavLinks billingEnabled={billingEnabled} collapsed={collapsed} />
      </aside>

      <div className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-bg px-4 py-3 sm:px-8">
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3 text-sm">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="hidden lg:inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control border-2 border-line bg-card text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer"
            >
              {collapsed ? (
                <PanelLeftOpen size={17} />
              ) : (
                <PanelLeftClose size={17} />
              )}
            </button>
            <span className="max-w-[160px] truncate font-semibold text-muted sm:max-w-[220px]">
              {workspaceName}
            </span>
            <span aria-hidden className="text-muted">
              /
            </span>
            <ShopSwitcher shops={shopProfiles} activeId={activeShopId} />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <ExtensionStatusDot />
            {billingEnabled && (
              <div
                className="flex overflow-hidden rounded-control border shadow-hard-sm"
                data-testid="credit-pill"
              >
                <span className="flex items-center gap-2 whitespace-nowrap bg-card px-3 py-2 font-mono text-sm font-semibold">
                  <Zap size={16} aria-hidden />
                  <span data-testid="credit-total">
                    {creditTotal.toLocaleString("en-US")}
                  </span>{" "}
                  left
                </span>
                <Link
                  href="/credits#add-credits"
                  className="whitespace-nowrap border-l bg-accent px-3 py-2 text-sm font-bold text-accent-on"
                >
                  Top up
                </Link>
              </div>
            )}
            <span
              className="hidden max-w-[160px] truncate text-sm text-muted md:inline-block lg:max-w-[220px]"
              title={userEmail}
            >
              {userEmail}
            </span>
            <ThemeToggle />
            <form action="/auth/sign-out" method="post">
              <button
                type="submit"
                className="btn-secondary min-h-[38px] whitespace-nowrap"
              >
                Sign out
              </button>
            </form>
          </div>
        </header>
        <main className="p-4 sm:p-8">{children}</main>
      </div>
    </div>
  );
}
