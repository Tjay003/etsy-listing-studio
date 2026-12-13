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
};

export default nextConfig;
