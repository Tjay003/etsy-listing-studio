"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, LayoutGrid, Loader2, X } from "lucide-react";
import { getVisibleNavItems } from "./nav-links";

const PRIMARY_DOCK_HREFS = ["/catalog", "/harvest", "/studio", "/sheets"];

function isRouteActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  return pathname === href || pathname.startsWith(href + "/");
}

export default function MobileBottomDock({
  isPlatformAdmin = false,
}: {
  billingEnabled?: boolean;
  isPlatformAdmin?: boolean;
}) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    setPendingHref(null);
    setMoreOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMoreOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [moreOpen]);

  const effectivePath = pendingHref ?? pathname;
  const visibleItems = getVisibleNavItems(isPlatformAdmin);
  const primaryItems = PRIMARY_DOCK_HREFS.map((href) =>
    visibleItems.find((item) => item.href === href)
  ).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const overflowItems = visibleItems.filter(
    (item) => !PRIMARY_DOCK_HREFS.includes(item.href)
  );

  const primaryMatchIndex = primaryItems.findIndex((item) =>
    isRouteActive(effectivePath, item.href)
  );
  const activeSlotIndex =
    moreOpen || primaryMatchIndex === -1 ? 4 : primaryMatchIndex;

  return (
    <>
      {/* Backdrop for floating More sheet */}
      <div
        aria-hidden={!moreOpen}
        onClick={() => setMoreOpen(false)}
        className={`fixed inset-0 z-30 bg-ink/30 backdrop-blur-[1px] lg:hidden motion-backdrop ${
          moreOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      />

      {/* Floating More tools sheet */}
      <div
        role="dialog"
        aria-label="More tools"
        aria-hidden={!moreOpen}
        data-state={moreOpen ? "open" : "closed"}
        className={`fixed inset-x-3 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.75rem)] z-40 mx-auto max-w-[460px] lg:hidden motion-sheet ${
          moreOpen ? "pointer-events-auto" : "pointer-events-none"
        }`}
      >
        <div className="rounded-[18px] border-2 border-line bg-bg-2 p-3 shadow-hard-lg">
          <div className="flex items-center justify-between px-1">
            <span className="font-display text-xs font-bold text-ink">
              More tools
            </span>
            <button
              type="button"
              tabIndex={moreOpen ? 0 : -1}
              onClick={() => setMoreOpen(false)}
              aria-label="Close more tools"
              className="inline-flex h-7 w-7 items-center justify-center rounded-control border-2 border-line bg-card text-ink shadow-hard-xs hover:bg-bg cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>

          <div className="mt-2 flex flex-col gap-1.5">
            {overflowItems.map(({ href, label, subtitle, icon: Icon }, idx) => {
              const active = isRouteActive(effectivePath, href);
              const isPendingItem =
                pendingHref === href && !isRouteActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  prefetch={true}
                  tabIndex={moreOpen ? 0 : -1}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    if (!isRouteActive(pathname, href)) {
                      setPendingHref(href);
                    }
                    setMoreOpen(false);
                  }}
                  style={{
                    transitionDelay: moreOpen
                      ? `${Math.min(idx * 35, 105)}ms`
                      : "0ms",
                  }}
                  className={`motion-sheet-item flex min-h-[48px] items-center gap-3 rounded-control border-2 border-line px-3 py-2 active:scale-[0.985] ${
                    active
                      ? "bg-accent text-accent-on shadow-hard-xs"
                      : "bg-card text-ink hover:bg-bg"
                  }`}
                >
                  <span
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-sm border border-line ${
                      active ? "bg-card text-ink" : "bg-bg-2 text-ink"
                    }`}
                  >
                    {isPendingItem ? (
                      <Loader2 size={16} className="animate-spin" aria-hidden />
                    ) : (
                      <Icon size={16} aria-hidden />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-display text-sm font-bold leading-tight">
                      {label}
                    </span>
                    <span
                      className={`block truncate text-[11px] ${
                        active ? "text-accent-on/80" : "text-muted"
                      }`}
                    >
                      {subtitle}
                    </span>
                  </span>
                  {active ? (
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-accent-on">
                      Active
                    </span>
                  ) : (
                    <ChevronRight
                      size={15}
                      className="shrink-0 text-muted"
                      aria-hidden
                    />
                  )}
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      {/* Floating bottom dock */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-[460px] lg:hidden"
      >
        <div className="rounded-[18px] border-2 border-line bg-card/95 backdrop-blur-md p-1.5 shadow-hard-lg">
          <div className="relative grid grid-cols-5 items-center">
            <span
              aria-hidden
              className="motion-dock-pill pointer-events-none absolute inset-y-0 left-0 w-1/5 rounded-[12px] border-2 border-line bg-accent shadow-hard-sm"
              style={{ transform: `translate3d(${activeSlotIndex * 100}%, 0, 0)` }}
            />

            {primaryItems.map(({ href, label, icon: Icon }) => {
              const isActive =
                !moreOpen && isRouteActive(effectivePath, href);
              const isPendingItem =
                pendingHref === href && !isRouteActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  prefetch={true}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => {
                    if (!isRouteActive(pathname, href)) {
                      setPendingHref(href);
                    }
                    setMoreOpen(false);
                  }}
                  className={`relative z-10 flex min-h-[50px] flex-col items-center justify-center gap-1 rounded-[12px] px-1 py-1.5 text-[10.5px] font-display font-bold leading-none tracking-[-0.01em] transition-colors duration-150 active:scale-[0.94] ${
                    isActive
                      ? "text-accent-on"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {isPendingItem ? (
                    <Loader2 size={18} className="animate-spin" aria-hidden />
                  ) : (
                    <Icon
                      size={18}
                      strokeWidth={isActive ? 2.4 : 2}
                      aria-hidden
                    />
                  )}
                  <span className="truncate max-w-full">{label}</span>
                </Link>
              );
            })}

            <button
              type="button"
              onClick={() => setMoreOpen((prev) => !prev)}
              aria-expanded={moreOpen}
              aria-label="More tools"
              className={`relative z-10 flex min-h-[50px] flex-col items-center justify-center gap-1 rounded-[12px] px-1 py-1.5 text-[10.5px] font-display font-bold leading-none tracking-[-0.01em] transition-colors duration-150 active:scale-[0.94] cursor-pointer ${
                activeSlotIndex === 4
                  ? "text-accent-on"
                  : "text-muted hover:text-ink"
              }`}
            >
              <span className="relative grid h-[18px] w-[18px] place-items-center">
                <LayoutGrid
                  size={18}
                  strokeWidth={activeSlotIndex === 4 ? 2.4 : 2}
                  aria-hidden
                  className={`absolute transition-[transform,opacity] duration-200 ${
                    moreOpen
                      ? "scale-75 rotate-90 opacity-0"
                      : "scale-100 rotate-0 opacity-100"
                  }`}
                />
                <X
                  size={18}
                  strokeWidth={2.4}
                  aria-hidden
                  className={`absolute transition-[transform,opacity] duration-200 ${
                    moreOpen
                      ? "scale-100 rotate-0 opacity-100"
                      : "scale-75 -rotate-90 opacity-0"
                  }`}
                />
              </span>
              <span>More</span>
            </button>
          </div>
        </div>
      </nav>
    </>
  );
}
