import { Loader2 } from "lucide-react";

export type RouteSkeletonKind =
  | "catalog"
  | "harvest"
  | "studio"
  | "sheets"
  | "shop-profiles"
  | "settings"
  | "credits"
  | "scrubber"
  | "admin"
  | "default";

const ROUTE_META: Record<RouteSkeletonKind, { title: string; subtitle: string }> = {
  catalog: {
    title: "My Products",
    subtitle: "Loading shop products and listing status...",
  },
  harvest: {
    title: "Add Products",
    subtitle: "Preparing import dropzone and extension queue...",
  },
  studio: {
    title: "Listing & Scene Studio",
    subtitle: "Loading product photos, drafts, and scene workbench...",
  },
  sheets: {
    title: "Export & Sheets",
    subtitle: "Loading approved listings and sync status...",
  },
  "shop-profiles": {
    title: "Shop Profiles",
    subtitle: "Loading shop rules, pricing, and scene slots...",
  },
  settings: {
    title: "Settings",
    subtitle: "Loading workspace settings and worker tokens...",
  },
  credits: {
    title: "Credit Wallet",
    subtitle: "Loading credit balance and usage ledger...",
  },
  scrubber: {
    title: "Quick Metadata Cleaner",
    subtitle: "Preparing metadata cleaner...",
  },
  admin: {
    title: "Admin",
    subtitle: "Loading platform spend and workspace credits...",
  },
  default: {
    title: "Loading",
    subtitle: "Loading page...",
  },
};

export function resolveRouteSkeletonKind(route?: string | null): RouteSkeletonKind {
  if (!route) return "default";
  const path = route.split("#")[0].split("?")[0];
  if (path === "/catalog" || path.startsWith("/catalog/")) return "catalog";
  if (path === "/harvest" || path.startsWith("/harvest/")) return "harvest";
  if (path === "/studio" || path.startsWith("/studio/")) return "studio";
  if (path === "/sheets" || path.startsWith("/sheets/")) return "sheets";
  if (path === "/shop-profiles" || path.startsWith("/shop-profiles/")) return "shop-profiles";
  if (path === "/settings" || path.startsWith("/settings/")) return "settings";
  if (path === "/credits" || path.startsWith("/credits/")) return "credits";
  if (path === "/scrubber" || path.startsWith("/scrubber/")) return "scrubber";
  if (path === "/admin" || path.startsWith("/admin/")) return "admin";
  return "default";
}

function SkeletonBody({ kind }: { kind: RouteSkeletonKind }) {
  switch (kind) {
    case "catalog":
      return (
        <div className="flex flex-col gap-5 animate-pulse">
          <div className="flex flex-wrap gap-2">
            <div className="h-9 w-20 rounded-control border-2 border-hair bg-card" />
            <div className="h-9 w-24 rounded-control border-2 border-hair bg-card" />
            <div className="h-9 w-24 rounded-control border-2 border-hair bg-card" />
            <div className="h-9 w-24 rounded-control border-2 border-hair bg-card" />
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="rounded-card border-2 border-line bg-card p-4 shadow-hard-sm space-y-3"
              >
                <div className="h-40 w-full rounded-control bg-bg-2" />
                <div className="h-4 w-4/5 rounded-control bg-bg-2" />
                <div className="h-4 w-1/2 rounded-control bg-bg-2/70" />
              </div>
            ))}
          </div>
        </div>
      );

    case "harvest":
      return (
        <div className="flex flex-col gap-6 animate-pulse">
          <div className="rounded-card border-2 border-dashed border-line bg-card p-8 shadow-hard-sm flex flex-col items-center gap-3">
            <div className="h-14 w-14 rounded-card bg-bg-2" />
            <div className="h-5 w-52 rounded-control bg-bg-2" />
            <div className="h-4 w-72 rounded-control bg-bg-2/70" />
          </div>
          <div className="rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-3">
            <div className="h-6 w-44 rounded-control bg-bg-2" />
            <div className="h-12 w-full rounded-control bg-bg-2/70" />
            <div className="h-12 w-full rounded-control bg-bg-2/70" />
          </div>
        </div>
      );

    case "studio":
      return (
        <div className="grid gap-4 lg:grid-cols-[220px_1fr_360px] animate-pulse">
          <div className="hidden lg:flex flex-col gap-3 rounded-card border-2 border-line bg-card p-3 shadow-hard-sm">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-2.5">
                <div className="h-11 w-11 shrink-0 rounded-control bg-bg-2" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 w-full rounded-control bg-bg-2" />
                  <div className="h-3 w-2/3 rounded-control bg-bg-2/70" />
                </div>
              </div>
            ))}
          </div>
          <div className="rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-4">
            <div className="h-64 w-full rounded-control bg-bg-2" />
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-16 rounded-control bg-bg-2/70" />
              ))}
            </div>
          </div>
          <div className="rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-4">
            <div className="grid grid-cols-4 gap-1.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-9 rounded-control bg-bg-2" />
              ))}
            </div>
            <div className="h-10 w-full rounded-control bg-bg-2/70" />
            <div className="h-28 w-full rounded-control bg-bg-2/70" />
            <div className="h-10 w-full rounded-control bg-bg-2/70" />
          </div>
        </div>
      );

    case "sheets":
      return (
        <div className="flex flex-col gap-5 animate-pulse">
          <div className="flex flex-wrap gap-2">
            <div className="h-10 w-44 rounded-control border-2 border-line bg-card shadow-hard-xs" />
            <div className="h-10 w-36 rounded-control border-2 border-line bg-card shadow-hard-xs" />
          </div>
          <div className="rounded-card border-2 border-line bg-card p-4 shadow-hard-md space-y-3">
            <div className="h-10 w-full rounded-control bg-bg-2" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-12 w-full rounded-control bg-bg-2/70" />
            ))}
          </div>
        </div>
      );

    case "shop-profiles":
      return (
        <div className="grid gap-6 lg:grid-cols-[340px_1fr] animate-pulse">
          <div className="space-y-4">
            <div className="space-y-3">
              <div className="h-16 w-full rounded-card border-2 border-line bg-card shadow-hard-sm" />
              <div className="h-16 w-full rounded-card border-2 border-line bg-card shadow-hard-sm" />
            </div>
            <div className="h-44 w-full rounded-card border-2 border-line bg-card p-4 shadow-hard-sm" />
          </div>
          <div className="rounded-card border-2 border-line bg-card p-6 shadow-hard-md space-y-4">
            <div className="h-6 w-48 rounded-control bg-bg-2" />
            <div className="h-10 w-full rounded-control bg-bg-2/70" />
            <div className="h-24 w-full rounded-control bg-bg-2/70" />
            <div className="h-24 w-full rounded-control bg-bg-2/70" />
            <div className="h-10 w-36 rounded-control bg-bg-2" />
          </div>
        </div>
      );

    case "settings":
      return (
        <div className="space-y-4 animate-pulse">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-3"
            >
              <div className="h-5 w-44 rounded-control bg-bg-2" />
              <div className="h-4 w-2/3 rounded-control bg-bg-2/70" />
              <div className="h-10 w-full rounded-control bg-bg-2/70" />
            </div>
          ))}
        </div>
      );

    case "credits":
      return (
        <div className="flex flex-col gap-6 animate-pulse">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="h-36 rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-3">
              <div className="h-4 w-32 rounded-control bg-bg-2" />
              <div className="h-9 w-24 rounded-control bg-bg-2" />
            </div>
            <div className="h-36 rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-3">
              <div className="h-4 w-36 rounded-control bg-bg-2" />
              <div className="h-9 w-24 rounded-control bg-bg-2" />
            </div>
          </div>
          <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
            <div className="rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-3">
              <div className="h-6 w-36 rounded-control bg-bg-2" />
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-11 w-full rounded-control bg-bg-2/70" />
              ))}
            </div>
            <div className="h-52 rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-3">
              <div className="h-5 w-36 rounded-control bg-bg-2" />
              <div className="h-16 w-full rounded-control bg-bg-2/70" />
            </div>
          </div>
        </div>
      );

    case "scrubber":
      return (
        <div className="animate-pulse">
          <div className="rounded-card border-2 border-dashed border-line bg-card p-8 shadow-hard-md flex flex-col items-center gap-3">
            <div className="h-16 w-16 rounded-card bg-bg-2" />
            <div className="h-6 w-52 rounded-control bg-bg-2" />
            <div className="h-4 w-72 rounded-control bg-bg-2/70" />
          </div>
        </div>
      );

    case "admin":
      return (
        <div className="flex flex-col gap-6 animate-pulse">
          <div className="grid gap-4 md:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="h-28 rounded-card border-2 border-line bg-card p-4 shadow-hard-md space-y-2"
              >
                <div className="h-4 w-28 rounded-control bg-bg-2" />
                <div className="h-8 w-20 rounded-control bg-bg-2" />
              </div>
            ))}
          </div>
          <div className="rounded-card border-2 border-line bg-card p-5 shadow-hard-md space-y-3">
            <div className="h-8 w-full rounded-control bg-bg-2" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-12 w-full rounded-control bg-bg-2/70" />
            ))}
          </div>
        </div>
      );

    default:
      return (
        <div className="flex flex-col gap-6 animate-pulse">
          <div className="flex flex-wrap gap-2">
            <div className="h-9 w-20 rounded-control border-2 border-hair bg-card" />
            <div className="h-9 w-24 rounded-control border-2 border-hair bg-card" />
            <div className="h-9 w-24 rounded-control border-2 border-hair bg-card" />
          </div>
          <div className="rounded-card border-2 border-line bg-card p-4 shadow-hard-md space-y-3">
            <div className="h-10 w-full rounded-control bg-bg-2" />
            <div className="h-14 w-full rounded-control bg-bg-2/70" />
            <div className="h-14 w-full rounded-control bg-bg-2/70" />
            <div className="h-14 w-full rounded-control bg-bg-2/70" />
          </div>
        </div>
      );
  }
}

export function RouteLoadingSkeleton({ route }: { route?: string | null }) {
  const kind = resolveRouteSkeletonKind(route);
  const meta = ROUTE_META[kind];
  const containerClass = kind === "studio" ? "w-full" : "mx-auto max-w-[1280px]";

  return (
    <div
      className={`${containerClass} flex flex-col gap-6`}
      aria-busy="true"
      aria-label={`Loading ${meta.title}`}
      data-testid="route-loading-skeleton"
      data-route={kind}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          {kind === "default" ? (
            <div className="h-8 w-52 animate-pulse rounded-control border-2 border-line bg-bg-2" />
          ) : (
            <h1 className="text-[32px] leading-tight text-ink">{meta.title}</h1>
          )}
          <p className="text-sm text-muted">{meta.subtitle}</p>
        </div>
        <span className="chip border bg-card text-muted">
          <Loader2 size={12} className="animate-spin" aria-hidden />
          Loading…
        </span>
      </div>

      <SkeletonBody kind={kind} />
    </div>
  );
}
