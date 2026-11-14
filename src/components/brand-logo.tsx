import React from "react";

export interface BrandLogoProps {
  className?: string;
  priority?: boolean;
}

/**
 * Theme-aware brand lockup logo.
 * Renders both dark and light SVG lockups with CSS-controlled visibility
 * to ensure 100% flicker-free rendering across SSR, OS preference, and manual toggles.
 */
export function BrandLogo({ className = "h-9", priority }: BrandLogoProps) {
  return (
    <span className="inline-flex items-center" data-testid="brand-logo">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo-lockup-dark.svg"
        alt="Listing Studio"
        className={`brand-logo-dark w-auto ${className}`}
        loading={priority ? "eager" : "lazy"}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo-lockup-light.svg"
        alt="Listing Studio"
        className={`brand-logo-light w-auto ${className}`}
        loading={priority ? "eager" : "lazy"}
      />
    </span>
  );
}

/**
 * Theme-aware standalone icon mark.
 */
export function BrandMark({ className = "h-8 w-8", priority }: BrandLogoProps) {
  return (
    <span className="inline-flex items-center" data-testid="brand-mark">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo-mark-dark.svg"
        alt="Listing Studio"
        className={`brand-logo-dark ${className}`}
        loading={priority ? "eager" : "lazy"}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo-mark-light.svg"
        alt="Listing Studio"
        className={`brand-logo-light ${className}`}
        loading={priority ? "eager" : "lazy"}
      />
    </span>
  );
}
