import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Brand sheets are uploaded through a server action (Vercel accepts up to 4.5 MB).
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  // Old links from before brands became one of three vendor types.
  async redirects() {
    return [
      { source: "/brands", destination: "/vendors", permanent: true },
      { source: "/brands/:path*", destination: "/vendors/:path*", permanent: true },
    ];
  },
};

export default nextConfig;
