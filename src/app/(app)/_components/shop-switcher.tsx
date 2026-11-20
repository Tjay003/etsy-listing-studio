"use client";

import { useTransition } from "react";
import { ChevronsUpDown } from "lucide-react";
import { setActiveShop } from "../actions";

export default function ShopSwitcher({
  shops,
  activeId,
}: {
  shops: { id: string; shop_name: string }[];
  activeId: string;
}) {
  const [pending, start] = useTransition();
  return (
    <label className="relative flex items-center">
      <span className="sr-only">Active shop profile</span>
      <select
        value={activeId}
        disabled={pending}
        onChange={(e) => start(() => setActiveShop(e.target.value))}
        className="min-h-[38px] max-w-[180px] sm:max-w-[240px] truncate appearance-none rounded-control border bg-card py-1 pl-3 pr-9 text-sm font-bold shadow-hard-sm"
      >
        {shops.map((s) => (
          <option key={s.id} value={s.id}>{s.shop_name}</option>
        ))}
      </select>
      <ChevronsUpDown size={14} className="pointer-events-none absolute right-3" />
    </label>
  );
}
