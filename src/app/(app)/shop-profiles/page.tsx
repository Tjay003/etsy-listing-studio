import { Suspense } from "react";
import { requireAppSession } from "@/lib/app-session";
import { getAiCapabilities, isBillingEnabled } from "@/lib/feature-flags";
import { setActiveShop, setCopywritingModeAction } from "../actions";
import { RouteLoadingSkeleton } from "../_components/route-loading-skeleton";
import NewShopForm from "./new-shop-form";
import ShopProfileForm from "./shop-profile-form";

export const dynamic = "force-dynamic";

export default function ShopProfilesPage() {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/shop-profiles" />}>
      <ShopProfilesContent />
    </Suspense>
  );
}

async function ShopProfilesContent() {
  const { workspace, shopProfiles, activeShop } = await requireAppSession();
  const billingEnabled = isBillingEnabled();
  const { copywritingApiEnabled } = getAiCapabilities();
  const modes = [
    {
      value: "cli_queue",
      title: "CLI queue · $0",
      body: "Jobs wait for your local agent. Run `pnpm jobs:worker` in a terminal (uses agy, then claude).",
      disabled: false,
    },
    {
      value: "direct_api",
      title: billingEnabled ? "Direct cloud API · 1 cr" : "Direct cloud API",
      body: copywritingApiEnabled
        ? "Runs on the server right away using your configured cloud LLM key."
        : "Disabled until GEMINI_API_KEY or OPENAI_API_KEY is configured on the server.",
      disabled: !copywritingApiEnabled,
    },
  ] as const;

  return (
    <div className="mx-auto max-w-[1280px]">
      <h1 className="text-[32px] leading-tight">Shop Profiles</h1>
      <div className="mt-6 grid gap-6 lg:grid-cols-[340px_1fr]">
        <div className="space-y-4">
          <ul className="space-y-3" aria-label="Shop profiles">
            {shopProfiles.map((s) => {
              const active = s.id === activeShop.id;
              return (
                <li key={s.id}>
                  <form action={setActiveShop.bind(null, s.id)}>
                    <button
                      type="submit"
                      aria-current={active ? "true" : undefined}
                      className={`card flex w-full items-center gap-3 p-3 text-left ${active ? "bg-accent text-accent-on shadow-hard-lg" : ""}`}
                    >
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-control border bg-card font-display text-sm font-bold text-ink">
                        {s.shop_name.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-bold">{s.shop_name}</span>
                        <span className="font-mono text-xs">next #{String(s.next_item_number).padStart(3, "0")}</span>
                      </span>
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
          <div className="rounded-card border border-dashed p-4"><NewShopForm /></div>

          <section className="card p-4" aria-label="Copywriting engine">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-base">Copywriting engine</h2>
              <span className="chip shrink-0 whitespace-nowrap border">WORKSPACE</span>
            </div>
            <div className="space-y-2">
              {modes.map((m) => {
                const selected = workspace.copywriting_mode === m.value;
                return (
                  <form key={m.value} action={setCopywritingModeAction}>
                    <input type="hidden" name="mode" value={m.value} />
                    <button
                      type="submit"
                      aria-pressed={selected}
                      disabled={m.disabled && !selected}
                      className={`w-full rounded-control border-chip p-3 text-left ${selected ? "border-line bg-accent-soft" : "border-hair"} ${m.disabled && !selected ? "opacity-60 cursor-not-allowed" : ""}`}
                    >
                      <span className="flex items-center justify-between gap-2 text-sm font-bold">
                        <span>{m.title}</span>
                        {m.disabled && (
                          <span className="chip shrink-0 whitespace-nowrap border bg-warn-bg text-warn-fg text-[10px]">NO API KEY</span>
                        )}
                      </span>
                      <span className="text-sm text-muted">{m.body}</span>
                    </button>
                  </form>
                );
              })}
            </div>
          </section>
        </div>

        <ShopProfileForm
          key={activeShop.id}
          shop={activeShop}
          otherShops={shopProfiles
            .filter(
              (s) =>
                s.id !== activeShop.id &&
                Array.isArray(s.scene_slots) &&
                s.scene_slots.length > 0
            )
            .map((s) => ({
              id: s.id,
              shop_name: s.shop_name,
              scene_slots: s.scene_slots ?? [],
            }))}
        />
      </div>
    </div>
  );
}
