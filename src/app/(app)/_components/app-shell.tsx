"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  User,
  Zap,
} from "lucide-react";
import NavLinks from "./nav-links";
import ShopSwitcher from "./shop-switcher";
import ExtensionStatusDot from "./extension-status-dot";
import MobileBottomDock from "./mobile-bottom-dock";
import { RouteLoadingSkeleton } from "./route-loading-skeleton";
import { BrandLogo } from "@/components/brand-logo";

type TextSizePreset = "normal" | "comfort" | "large";
const TEXT_SIZE_STORAGE_KEY = "etsy_studio_text_size";

interface ShopItem {
  id: string;
  shop_name: string;
}

interface AppShellProps {
  workspaceName: string;
  userEmail: string;
  discordUsername?: string | null;
  discordAvatarUrl?: string | null;
  shopProfiles: ShopItem[];
  activeShopId: string;
  billingEnabled: boolean;
  isPlatformAdmin?: boolean;
  creditTotal: number;
  discordInviteUrl?: string | null;
  children: React.ReactNode;
}

const STORAGE_KEY = "etsy_studio_sidebar_collapsed";

export default function AppShell({
  workspaceName,
  userEmail,
  discordUsername = null,
  discordAvatarUrl = null,
  shopProfiles,
  activeShopId,
  billingEnabled,
  isPlatformAdmin = false,
  creditTotal,
  discordInviteUrl = null,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [textSize, setTextSize] = useState<TextSizePreset>("comfort");
  const userMenuRef = useRef<HTMLDivElement>(null);
  const displayName = discordUsername ? `@${discordUsername}` : userEmail;

  useEffect(() => {
    setPendingPath(null);
  }, [pathname]);

  useEffect(() => {
    if (!pendingPath) return;
    const timer = window.setTimeout(() => setPendingPath(null), 15_000);
    return () => window.clearTimeout(timer);
  }, [pendingPath]);

  const handleStartNavigation = (
    href: string,
    event?: ReactMouseEvent<HTMLAnchorElement>
  ) => {
    if (
      event &&
      (event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        event.button !== 0)
    ) {
      return;
    }
    const targetPath = href.split("#")[0].split("?")[0];
    if (targetPath === pathname) {
      setPendingPath(null);
      return;
    }
    setPendingPath(targetPath);
    try {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    } catch {
      window.scrollTo(0, 0);
    }
  };

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "true");
      const savedSize = window.localStorage.getItem(TEXT_SIZE_STORAGE_KEY);
      if (savedSize === "normal" || savedSize === "comfort" || savedSize === "large") {
        setTextSize(savedSize);
        document.documentElement.setAttribute("data-text-size", savedSize);
      } else {
        document.documentElement.setAttribute("data-text-size", "comfort");
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleSelectTextSize = (nextSize: TextSizePreset) => {
    setTextSize(nextSize);
    document.documentElement.setAttribute("data-text-size", nextSize);
    try {
      window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, nextSize);
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (!userMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(event.target as Node)
      ) {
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
      {/* Desktop Sidebar (lg+) */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:gap-4 bg-bg-2 lg:sticky lg:top-0 lg:h-screen lg:border-r ${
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
            onClick={(e) => handleStartNavigation("/catalog", e)}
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

        <NavLinks
          billingEnabled={billingEnabled}
          isPlatformAdmin={isPlatformAdmin}
          collapsed={collapsed}
          pendingPath={pendingPath}
          onStartNavigation={handleStartNavigation}
        />
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-40 lg:static border-b bg-bg px-3 py-2.5 sm:px-8 sm:py-3">
          {/* Top bar row: Mobile LS mark + Desktop workspace breadcrumb | Top-right Extension + User */}
          <div className="flex items-center justify-between gap-2 flex-nowrap">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3 text-sm">
              <Link
                href="/catalog"
                onClick={(e) => handleStartNavigation("/catalog", e)}
                title="Listing Studio"
                className="lg:hidden grid h-8 w-8 sm:h-9 sm:w-9 shrink-0 place-items-center rounded-control border-2 border-line bg-accent font-display text-xs font-bold text-accent-on shadow-hard-xs transition-transform duration-100 active:scale-95"
              >
                LS
              </Link>

              <div className="hidden lg:flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={toggleSidebar}
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control border-2 border-line bg-card text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer"
                >
                  {collapsed ? (
                    <PanelLeftOpen size={17} />
                  ) : (
                    <PanelLeftClose size={17} />
                  )}
                </button>
                <span className="max-w-[220px] truncate font-semibold text-muted">
                  {workspaceName}
                </span>
                <span aria-hidden className="text-muted">
                  /
                </span>
                <ShopSwitcher shops={shopProfiles} activeId={activeShopId} />
              </div>
            </div>

            <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-3">
              <ExtensionStatusDot />
              <div
                className="hidden md:flex overflow-hidden rounded-control border shadow-hard-sm"
                data-testid="credit-pill"
              >
                <Link
                  href="/credits"
                  onClick={(e) => handleStartNavigation("/credits", e)}
                  className="flex items-center gap-2 whitespace-nowrap bg-card px-3 py-2 font-mono text-sm font-semibold hover:bg-bg-2"
                >
                  <Zap size={16} aria-hidden />
                  <span data-testid="credit-total">
                    {creditTotal.toLocaleString("en-US")}
                  </span>{" "}
                  credits
                </Link>
                {billingEnabled && (
                  <Link
                    href="/credits#add-credits"
                    onClick={(e) => handleStartNavigation("/credits#add-credits", e)}
                    className="whitespace-nowrap border-l bg-accent px-3 py-2 text-sm font-bold text-accent-on"
                  >
                    Top up
                  </Link>
                )}
              </div>
              <div className="relative" ref={userMenuRef}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((prev) => !prev)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  data-testid="user-menu-trigger"
                  title={displayName}
                  className="inline-flex h-8 sm:h-[38px] items-center gap-1.5 sm:gap-2 rounded-control border-2 border-line bg-card px-2 sm:px-2.5 text-sm font-semibold text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer"
                >
                  {discordAvatarUrl ? (
                    // External Discord CDN avatar URL; skip next/image domain config
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={discordAvatarUrl}
                      alt=""
                      className="h-5 w-5 sm:h-6 sm:w-6 shrink-0 rounded-full border-2 border-line object-cover"
                    />
                  ) : (
                    <User
                      size={15}
                      className="shrink-0 text-muted"
                      aria-hidden
                    />
                  )}
                  <span className="inline-block max-w-[88px] sm:max-w-[140px] truncate text-[11px] sm:text-xs">
                    {displayName}
                  </span>
                  <ChevronDown
                    size={13}
                    className={`shrink-0 text-muted transition-transform duration-150 ${
                      userMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden
                  />
                </button>

                <div
                  role="menu"
                  aria-hidden={!userMenuOpen}
                  data-state={userMenuOpen ? "open" : "closed"}
                  data-testid="user-menu-popover"
                  className={`motion-popover absolute right-0 top-full z-50 mt-2 w-64 rounded-card border-2 border-line bg-card p-3 shadow-hard-md ${
                    userMenuOpen ? "pointer-events-auto" : "pointer-events-none"
                  }`}
                >
                  <div className="flex items-center gap-2.5 pb-2.5">
                    {discordAvatarUrl && (
                      // External Discord CDN avatar URL; skip next/image domain config
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={discordAvatarUrl}
                        alt=""
                        className="h-9 w-9 shrink-0 rounded-full border-2 border-line object-cover"
                      />
                    )}
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                        Signed in as
                      </span>
                      <span
                        className="truncate text-xs font-semibold text-ink"
                        title={displayName}
                      >
                        {displayName}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 border-t border-hair py-2.5">
                    <span className="text-xs font-semibold text-ink">
                      Text Size
                    </span>
                    <div
                      role="group"
                      aria-label="Text size"
                      className="grid grid-cols-3 gap-1 rounded-control border border-line bg-bg-2 p-1"
                    >
                      {(
                        [
                          { id: "normal", label: "14px" },
                          { id: "comfort", label: "16px" },
                          { id: "large", label: "18px" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          tabIndex={userMenuOpen ? 0 : -1}
                          aria-pressed={textSize === opt.id}
                          onClick={() => handleSelectTextSize(opt.id)}
                          className={`min-h-[30px] rounded-[7px] px-2 text-xs font-bold transition-colors cursor-pointer ${
                            textSize === opt.id
                              ? "bg-accent text-accent-on"
                              : "text-ink hover:bg-card"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {discordInviteUrl && (
                    <div className="border-t border-hair py-2.5">
                      <a
                        href={discordInviteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        tabIndex={userMenuOpen ? 0 : -1}
                        data-testid="discord-invite-link"
                        className="btn-secondary min-h-[36px] w-full justify-center whitespace-nowrap text-xs"
                      >
                        <MessageSquare size={14} aria-hidden />
                        <span>Join Discord</span>
                      </a>
                    </div>
                  )}

                  <div className="border-t border-hair pt-2.5">
                    <form action="/auth/sign-out" method="post">
                      <button
                        type="submit"
                        tabIndex={userMenuOpen ? 0 : -1}
                        className="btn-secondary min-h-[36px] w-full justify-center whitespace-nowrap text-xs"
                      >
                        Sign out
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile workspace context sub-bar */}
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-hair pt-2 text-xs lg:hidden">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="max-w-[110px] truncate font-semibold text-muted">
                {workspaceName}
              </span>
              <span aria-hidden className="text-muted">
                /
              </span>
              <ShopSwitcher shops={shopProfiles} activeId={activeShopId} />
            </div>

            <div className="flex shrink-0 items-center gap-1.5 md:hidden">
              {discordInviteUrl && (
                <a
                  href={discordInviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1 rounded-control border-2 border-line bg-card px-2 text-[11px] font-semibold text-ink shadow-hard-xs whitespace-nowrap"
                >
                  <MessageSquare
                    size={13}
                    className="shrink-0 text-muted"
                    aria-hidden
                  />
                  <span>Discord</span>
                </a>
              )}
              <Link
                href="/credits"
                onClick={(e) => handleStartNavigation("/credits", e)}
                className="inline-flex h-8 items-center gap-1 rounded-control border-2 border-line bg-accent px-2 font-mono text-[11px] font-bold text-accent-on shadow-hard-xs whitespace-nowrap"
              >
                <Zap size={12} aria-hidden />
                <span>{creditTotal.toLocaleString("en-US")}</span>
              </Link>
            </div>
          </div>
        </header>

        <main className="p-4 pb-24 sm:p-8 sm:pb-24 lg:pb-8">
          {pendingPath && <RouteLoadingSkeleton route={pendingPath} />}
          <div
            className={pendingPath ? "hidden" : undefined}
            aria-hidden={pendingPath ? true : undefined}
          >
            {children}
          </div>
        </main>
      </div>

      <MobileBottomDock
        billingEnabled={billingEnabled}
        isPlatformAdmin={isPlatformAdmin}
        pendingPath={pendingPath}
        onStartNavigation={handleStartNavigation}
      />
    </div>
  );
}
