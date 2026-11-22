"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, MessageSquare, PanelLeftClose, PanelLeftOpen, User, Zap } from "lucide-react";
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
  discordInviteUrl?: string | null;
  children: React.ReactNode;
}

const STORAGE_KEY = "etsy_studio_sidebar_collapsed";

export default function AppShell({
  workspaceName,
  userEmail,
  shopProfiles,
  activeShopId,
  billingEnabled,
  creditTotal,
  discordInviteUrl = null,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const isStudioRoute = Boolean(pathname?.startsWith("/studio"));
  const [collapsed, setCollapsed] = useState(isStudioRoute);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isStudioRoute) {
      setCollapsed(true);
      return;
    }
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "true");
    } catch {
      // ignore storage errors
    }
  }, [isStudioRoute]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [userMenuOpen]);

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev;
      if (!isStudioRoute) {
        try {
          window.localStorage.setItem(STORAGE_KEY, String(next));
        } catch {
          // ignore storage errors
        }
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
        </div>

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
            {discordInviteUrl && (
              <a
                href={discordInviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="discord-invite-link"
                className="inline-flex h-[38px] items-center gap-2 rounded-control border-2 border-line bg-card px-2.5 text-xs font-semibold text-ink shadow-hard-xs hover:bg-bg-2 whitespace-nowrap"
              >
                <MessageSquare size={14} className="shrink-0 text-muted" aria-hidden />
                <span>Join Discord</span>
              </a>
            )}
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
            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setUserMenuOpen((prev) => !prev)}
                aria-expanded={userMenuOpen}
                aria-haspopup="menu"
                data-testid="user-menu-trigger"
                title={userEmail}
                className="inline-flex h-[38px] items-center gap-2 rounded-control border-2 border-line bg-card px-2.5 text-sm font-semibold text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer"
              >
                <User size={16} className="shrink-0 text-muted" aria-hidden />
                <span className="hidden max-w-[140px] truncate text-xs sm:inline-block">
                  {userEmail}
                </span>
                <ChevronDown
                  size={14}
                  className={`shrink-0 text-muted transition-transform ${
                    userMenuOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden
                />
              </button>

              {userMenuOpen && (
                <div
                  role="menu"
                  data-testid="user-menu-popover"
                  className="absolute right-0 top-full z-50 mt-2 w-64 rounded-card border-2 border-line bg-card p-3 shadow-hard-md"
                >
                  <div className="flex flex-col gap-0.5 pb-2.5">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Signed in as
                    </span>
                    <span className="truncate text-xs font-semibold text-ink" title={userEmail}>
                      {userEmail}
                    </span>
                  </div>

                  <div className="flex items-center justify-between border-t border-hair py-2.5">
                    <span className="text-xs font-semibold text-ink">Theme</span>
                    <ThemeToggle />
                  </div>

                  <div className="border-t border-hair pt-2.5">
                    <form action="/auth/sign-out" method="post">
                      <button
                        type="submit"
                        className="btn-secondary min-h-[36px] w-full justify-center whitespace-nowrap text-xs"
                      >
                        Sign out
                      </button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="p-4 sm:p-8">{children}</main>
      </div>
    </div>
  );
}
