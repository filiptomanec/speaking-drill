import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // E2E tests build into their own folder so they never touch a running dev server's .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  logging: { browserToTerminal: "warn" },
  cacheComponents: true,
  partialPrefetching: true,
  // Baseline hardening; HSTS comes from Vercel. The microphone stays allowed for this site only.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=()" },
        ],
      },
    ];
  },
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
