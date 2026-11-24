/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    outputFileTracingIncludes: {
      "/api/extension/download": ["./extension/**/*"],
    },
  },
};

export default nextConfig;
