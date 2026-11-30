import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SupplierImage, SUPPLIER_IMAGE_FALLBACK } from "@/components/supplier-image";

const render = (props: React.ComponentProps<typeof SupplierImage>) =>
  renderToStaticMarkup(React.createElement(SupplierImage, props));

describe("SupplierImage", () => {
  it("hotlinks supplier CDNs without a Referer, lazily", () => {
    const html = render({ src: "https://ae01.alicdn.com/kf/abc.jpg", alt: "", className: "h-9 w-9" });

    expect(html).toContain('src="https://ae01.alicdn.com/kf/abc.jpg"');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    // Neutral tile behind the image while it loads or when it falls back.
    expect(html).toMatch(/class="[^"]*\bbg-bg-2\b[^"]*\bh-9 w-9\b/);
  });

  it("renders the placeholder when there is no src", () => {
    expect(render({ src: null, alt: "" })).toContain(`src="${SUPPLIER_IMAGE_FALLBACK}"`);
  });

  it("lets callers override loading for above-the-fold images", () => {
    expect(render({ src: "/a.jpg", alt: "", loading: "eager" })).toContain('loading="eager"');
  });
});
