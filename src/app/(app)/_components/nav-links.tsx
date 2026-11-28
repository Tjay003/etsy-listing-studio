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
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  subtitle: string;
  icon: LucideIcon;
}

export const WORKFLOW_NAV_ITEMS: NavItem[] = [
  { href: "/harvest", label: "Harvest", subtitle: "Import links", icon: Link2 },
  { href: "/catalog", label: "Catalog", subtitle: "Product list", icon: Package },
  { href: "/studio", label: "Studio", subtitle: "AI editor", icon: Sparkles },
  { href: "/sheets", label: "Export", subtitle: "CSV & Sheets", icon: Sheet },
];

export const TOOLS_NAV_ITEMS: NavItem[] = [
  { href: "/scrubber", label: "Cleaner", subtitle: "EXIF strip", icon: ShieldCheck },
  { href: "/shop-profiles", label: "Rules", subtitle: "Shop rules", icon: Store },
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

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  const effectivePath = pendingHref ?? pathname;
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
        const base = `flex min-h-[42px] shrink-0 items-center gap-3 rounded-control text-sm font-semibold transition-[background-color,color,transform,box-shadow] duration-150 active:translate-x-[1px] active:translate-y-[1px] ${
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
      {renderGroup("Workflow", WORKFLOW_NAV_ITEMS)}
      <div className="border-t border-hair pt-2">
        {renderGroup("Tools & Setup", toolsItems)}
      </div>
    </nav>
  );
}
