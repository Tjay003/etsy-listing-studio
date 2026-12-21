"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Package,
  Link2,
  Sparkles,
  ShieldCheck,
  Sheet,
  Wallet,
  Store,
  Settings,
  Shield,
  Loader2,
  ChevronDown,
  ChevronUp,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  subtitle: string;
  icon: LucideIcon;
}

const SHOW_SETUP_STORAGE_KEY = "etsy_studio_show_setup";
const SETUP_ROUTES = ["/scrubber", "/shop-profiles", "/settings", "/credits", "/admin"];

export const WORKFLOW_NAV_ITEMS: NavItem[] = [
  { href: "/harvest", label: "1. Add Products", subtitle: "Import links & photos", icon: Link2 },
  { href: "/catalog", label: "2. My Products", subtitle: "All shop products", icon: Package },
  { href: "/studio", label: "3. Listing Notebook", subtitle: "Photos & copy", icon: Sparkles },
  { href: "/sheets", label: "4. Export & Sheets", subtitle: "Sheets & ZIP", icon: Sheet },
];

export const TOOLS_NAV_ITEMS: NavItem[] = [
  { href: "/scrubber", label: "Photo Cleaner", subtitle: "EXIF strip", icon: ShieldCheck },
  { href: "/shop-profiles", label: "Shop Rules", subtitle: "Shop rules", icon: Store },
  { href: "/settings", label: "Settings", subtitle: "Worker & auth", icon: Settings },
];

export const NAV_ITEMS: NavItem[] = [
  ...WORKFLOW_NAV_ITEMS,
  ...TOOLS_NAV_ITEMS,
  { href: "/credits", label: "Credits", subtitle: "Usage & topup", icon: Wallet },
];

const ADMIN_NAV_ITEM: NavItem = {
  href: "/admin",
  label: "Admin",
  subtitle: "Credits & spend",
  icon: Shield,
};

export function getVisibleNavItems(isPlatformAdmin = false): NavItem[] {
  return isPlatformAdmin ? [...NAV_ITEMS, ADMIN_NAV_ITEM] : NAV_ITEMS;
}

export default function NavLinks({
  isPlatformAdmin = false,
  collapsed = false,
  onNavigate,
}: {
  billingEnabled?: boolean;
  isPlatformAdmin?: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(false);

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  useEffect(() => {
    try {
      setShowSetup(window.localStorage.getItem(SHOW_SETUP_STORAGE_KEY) === "true");
    } catch {
      // ignore storage errors
    }
  }, []);

  const effectivePath = pendingHref ?? pathname;
  const onSetupRoute = SETUP_ROUTES.some(
    (route) => effectivePath === route || effectivePath.startsWith(route + "/")
  );
  const setupVisible = collapsed || showSetup || onSetupRoute;

  const toggleSetup = () => {
    setShowSetup((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SHOW_SETUP_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toolsItems = isPlatformAdmin
    ? [...TOOLS_NAV_ITEMS, ADMIN_NAV_ITEM]
    : TOOLS_NAV_ITEMS;

  const renderGroup = (title: string, items: NavItem[]) => (
    <div className="flex flex-col gap-1.5">
      {!collapsed && <div className="mono-head px-1 pt-1">{title}</div>}
      {items.map(({ href, label, icon: Icon }) => {
        const active =
          effectivePath === href || effectivePath.startsWith(href + "/");
        const isPendingItem =
          pendingHref === href &&
          !(pathname === href || pathname.startsWith(href + "/"));
        const base = `flex min-h-[44px] shrink-0 items-center gap-3 rounded-control text-sm font-semibold transition-[background-color,color,transform,box-shadow] duration-150 active:translate-x-[1px] active:translate-y-[1px] ${
          collapsed ? "px-3 lg:justify-center lg:px-0 lg:w-11" : "px-3"
        }`;
        return (
          <Link
            key={href}
            href={href}
            prefetch={true}
            onClick={() => {
              if (!(pathname === href || pathname.startsWith(href + "/"))) {
                setPendingHref(href);
              }
              onNavigate?.();
            }}
            aria-current={active ? "page" : undefined}
            title={collapsed ? label : undefined}
            className={`${base} ${
              active
                ? "border bg-accent text-accent-on shadow-hard-md"
                : "text-ink hover:bg-card"
            }`}
          >
            {isPendingItem ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Icon size={18} />
            )}
            <span className={`whitespace-nowrap ${collapsed ? "lg:hidden" : ""}`}>
              {label}
            </span>
          </Link>
        );
      })}
    </div>
  );

  return (
    <nav aria-label="Primary" className="flex flex-col gap-4">
      {renderGroup("Daily Work", WORKFLOW_NAV_ITEMS)}
      <div className="border-t border-hair pt-2">
        {!collapsed && (
          <button
            type="button"
            data-testid="nav-toggle-setup"
            aria-expanded={setupVisible}
            onClick={toggleSetup}
            className="mb-1.5 flex min-h-[38px] w-full items-center justify-between rounded-control px-2 text-xs font-bold text-muted hover:bg-card hover:text-ink cursor-pointer"
          >
            <span>{setupVisible ? "Hide Setup Tabs" : "Show Setup Tabs"}</span>
            {setupVisible ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        )}
        {setupVisible && renderGroup("Shop Setup", toolsItems)}
      </div>
    </nav>
  );
}
