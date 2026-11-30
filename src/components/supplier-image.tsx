"use client";

import React, { useEffect, useState, type ImgHTMLAttributes } from "react";

export const SUPPLIER_IMAGE_FALLBACK = "/placeholder.svg";

type SupplierImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "referrerPolicy"> & {
  src: string | null | undefined;
};

/**
 * Image that may be hotlinked from a supplier CDN (AliExpress `alicdn`, etc.).
 * Those CDNs reject requests with a foreign Referer, so it never sends one, and a
 * dead URL falls back to the neutral placeholder tile instead of a broken-image icon.
 * Same-origin `/api/storage/...` URLs work through it unchanged.
 */
export function SupplierImage({ src, className = "", onError, loading = "lazy", ...rest }: SupplierImageProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);

  const resolved = !src || failed ? SUPPLIER_IMAGE_FALLBACK : src;
  return (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- alt comes from the caller via rest
    <img
      {...rest}
      src={resolved}
      referrerPolicy="no-referrer"
      loading={loading}
      decoding="async"
      className={`bg-bg-2 ${className}`.trim()}
      onError={(event) => {
        if (resolved !== SUPPLIER_IMAGE_FALLBACK) setFailed(true);
        onError?.(event);
      }}
    />
  );
}
