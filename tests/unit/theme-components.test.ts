import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrandLogo, BrandMark } from "@/components/brand-logo";

describe("Theme Components & Assets (Light-only)", () => {
  it("BrandLogo renders lockup SVG cleanly", () => {
    const html = renderToStaticMarkup(React.createElement(BrandLogo, { className: "h-9", priority: true }));

    expect(html).toContain("/brand/logo-lockup-light.svg");
    expect(html).toContain("brand-logo-light");
    expect(html).toContain('loading="eager"');
    expect(html).toContain('data-testid="brand-logo"');
  });

  it("BrandMark renders standalone icon mark SVG cleanly", () => {
    const html = renderToStaticMarkup(React.createElement(BrandMark, { className: "h-8 w-8" }));

    expect(html).toContain("/brand/logo-mark-light.svg");
    expect(html).toContain("brand-logo-light");
    expect(html).toContain('data-testid="brand-mark"');
  });
});
