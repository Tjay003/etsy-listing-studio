"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Package, Link2, Sparkles, ShieldCheck, Sheet, Wallet, Store, Settings, Loader2, type LucideIcon } from "lucide-react";

interface Item {
  href: string;
  label: string;
  icon: LucideIcon;
}

const ITEMS: Item[] = [
  { href: "/catalog", label: "Catalog", icon: Package },
  { href: "/harvest", label: "Harvest", icon: Link2 },
  { href: "/studio", label: "Studio", icon: Sparkles },
  { href: "/scrubber", label: "Cleaner", icon: ShieldCheck },
  { href: "/sheets", label: "Export", icon: Sheet },
  { href: "/credits", label: "Credits", icon: Wallet },
  { href: "/shop-profiles", label: "Rules", icon: Store },
  { href: "/settings", label: "Settings", icon: Settings },
];

export default function NavLinks({
  billingEnabled = false,
  collapsed = false,
}: {
  billingEnabled?: boolean;
  collapsed?: boolean;
}) {
  const pathname = usePathname();
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  const effectivePath = pendingHref ?? pathname;
  const visibleItems = billingEnabled ? ITEMS : ITEMS.filter((item) => item.href !== "/credits");

  return (
    <nav aria-label="Primary" className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
      {visibleItems.map(({ href, label, icon: Icon }) => {
        const active = effectivePath === href || effectivePath.startsWith(href + "/");
        const isPendingItem = pendingHref === href && !(pathname === href || pathname.startsWith(href + "/"));
        const base = `flex min-h-[44px] shrink-0 items-center gap-3 rounded-control text-sm font-semibold transition-colors ${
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
            }}
            aria-current={active ? "page" : undefined}
            title={collapsed ? label : undefined}
            className={`${base} ${active ? "border bg-accent text-accent-on shadow-hard-md" : "text-ink hover:bg-card"}`}
          >
            {isPendingItem ? <Loader2 size={18} className="animate-spin" /> : <Icon size={18} />}
            <span className={`whitespace-nowrap ${collapsed ? "lg:hidden" : ""}`}>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
