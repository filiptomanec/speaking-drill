import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // E2E tests build into their own folder so they never touch a running dev server's .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  logging: { browserToTerminal: "warn" },
  cacheComponents: true,
  partialPrefetching: true,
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
