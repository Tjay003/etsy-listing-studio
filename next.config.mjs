/**
 * Baseline headers for every response. Nothing in the app frames its own
 * pages (the extension uses a content script, not an iframe), so framing is
 * denied outright. A full Content-Security-Policy is a separate follow-up.
 */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The verify-etsy-studio skill builds into .verify/next so it never shares .next with `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  experimental: {
    outputFileTracingIncludes: {
      "/api/extension/download": ["./extension/**/*"],
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
