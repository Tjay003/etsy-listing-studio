import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrandLogo, BrandMark } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";

describe("Theme Components & Assets", () => {
  it("BrandLogo renders both dark and light lockup SVGs with theme visibility classes", () => {
    const html = renderToStaticMarkup(React.createElement(BrandLogo, { className: "h-9", priority: true }));

    // Must contain both SVGs for flicker-free CSS theme switching
    expect(html).toContain("/brand/logo-lockup-dark.svg");
    expect(html).toContain("/brand/logo-lockup-light.svg");
    expect(html).toContain("brand-logo-dark");
    expect(html).toContain("brand-logo-light");
    expect(html).toContain('loading="eager"');
    expect(html).toContain('data-testid="brand-logo"');
  });

  it("BrandMark renders both dark and light standalone icon mark SVGs", () => {
    const html = renderToStaticMarkup(React.createElement(BrandMark, { className: "h-8 w-8" }));

    expect(html).toContain("/brand/logo-mark-dark.svg");
    expect(html).toContain("/brand/logo-mark-light.svg");
    expect(html).toContain("brand-logo-dark");
    expect(html).toContain("brand-logo-light");
    expect(html).toContain('data-testid="brand-mark"');
  });

  it("ThemeToggle renders button with theme-conditional icon classes", () => {
    const html = renderToStaticMarkup(React.createElement(ThemeToggle, { className: "custom-class" }));

    expect(html).toContain('data-testid="theme-toggle"');
    expect(html).toContain("theme-dark-only");
    expect(html).toContain("theme-light-only");
    expect(html).toContain("custom-class");
    expect(html).toContain('aria-label="Switch to dark mode"');
  });
});
