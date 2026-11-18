"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Package, Sparkles, ShieldCheck, Sheet, Wallet, Store, type LucideIcon } from "lucide-react";

interface Item {
  href: string;
  label: string;
  icon: LucideIcon;
  ready: boolean;
}

const ITEMS: Item[] = [
  { href: "/catalog", label: "Catalog & Ingest", icon: Package, ready: true },
  { href: "/studio", label: "Listing & Scene Studio", icon: Sparkles, ready: true },
  { href: "/scrubber", label: "Metadata Cleaner", icon: ShieldCheck, ready: true },
  { href: "/sheets", label: "Sheets & Export", icon: Sheet, ready: true },
  { href: "/credits", label: "Credits & Usage", icon: Wallet, ready: true },
  { href: "/shop-profiles", label: "Shop Profiles", icon: Store, ready: true },
];

export default function NavLinks({ billingEnabled = false }: { billingEnabled?: boolean }) {
  const pathname = usePathname();
  const visibleItems = billingEnabled ? ITEMS : ITEMS.filter((item) => item.href !== "/credits");
  return (
    <nav aria-label="Primary" className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
      {visibleItems.map(({ href, label, icon: Icon, ready }) => {
        const active = pathname === href || pathname.startsWith(href + "/");
        const base = "flex min-h-[44px] shrink-0 items-center gap-3 rounded-control px-3 text-sm font-semibold";
        if (!ready) {
          return (
            <span key={href} aria-disabled="true" className={`${base} cursor-not-allowed text-muted`} title="Coming soon">
              <Icon size={18} />
              <span className="whitespace-nowrap">{label}</span>
              <span className="chip ml-auto hidden border bg-bg-2 lg:inline-flex">SOON</span>
            </span>
          );
        }
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`${base} ${active ? "border bg-accent text-accent-on shadow-hard-md" : "text-ink hover:bg-card"}`}
          >
            <Icon size={18} />
            <span className="whitespace-nowrap">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
