import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

(globalThis as { React?: typeof React }).React = React;

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/catalog",
}));

import NavLinks from "@/app/(app)/_components/nav-links";
import {
  RouteLoadingSkeleton,
  resolveRouteSkeletonKind,
} from "@/app/(app)/_components/route-loading-skeleton";

describe("RouteLoadingSkeleton & optimistic tab switching", () => {
  it("maps all app routes (including dynamic/hash/query variants) and unknown paths", () => {
    expect(resolveRouteSkeletonKind("/catalog")).toBe("catalog");
    expect(resolveRouteSkeletonKind("/harvest")).toBe("harvest");
    expect(resolveRouteSkeletonKind("/studio")).toBe("studio");
    expect(resolveRouteSkeletonKind("/studio/prod-123?tab=copy")).toBe("studio");
    expect(resolveRouteSkeletonKind("/sheets")).toBe("sheets");
    expect(resolveRouteSkeletonKind("/shop-profiles")).toBe("shop-profiles");
    expect(resolveRouteSkeletonKind("/settings")).toBe("settings");
    expect(resolveRouteSkeletonKind("/credits#add-credits")).toBe("credits");
    expect(resolveRouteSkeletonKind("/scrubber")).toBe("scrubber");
    expect(resolveRouteSkeletonKind("/admin")).toBe("admin");
    expect(resolveRouteSkeletonKind("/unknown-route")).toBe("default");
    expect(resolveRouteSkeletonKind(null)).toBe("default");
  });

  it("renders destination header and busy state inside RouteLoadingSkeleton", () => {
    const html = renderToStaticMarkup(
      React.createElement(RouteLoadingSkeleton, { route: "/shop-profiles" })
    );

    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-testid="route-loading-skeleton"');
    expect(html).toContain('data-route="shop-profiles"');
    expect(html).toContain("Shop Profiles");
  });

  it("immediately activates the clicked tab without putting a spinner on the nav button", () => {
    const html = renderToStaticMarkup(
      React.createElement(NavLinks, { pendingPath: "/shop-profiles" })
    );

    expect(html).toContain('href="/shop-profiles"');
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("animate-spin");
  });

  it("removes prefetch={true} from sidebar and mobile dock navigation links", () => {
    const root = join(__dirname, "..", "..");
    const navSource = readFileSync(
      join(root, "src", "app", "(app)", "_components", "nav-links.tsx"),
      "utf8"
    );
    const dockSource = readFileSync(
      join(root, "src", "app", "(app)", "_components", "mobile-bottom-dock.tsx"),
      "utf8"
    );

    expect(navSource).not.toContain("prefetch={true}");
    expect(dockSource).not.toContain("prefetch={true}");
  });
});
