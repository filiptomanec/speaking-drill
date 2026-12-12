import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));
const envSetup = path.join(root, "tests/setup/env.ts");

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.join(root, "src"),
      // Next's guard module throws outside a server bundle; tests import server code directly.
      "server-only": path.join(root, "tests/stubs/empty.ts"),
    },
  },
  test: {
    projects: [
      // Offline projects get generated test secrets and the fakes (tests/setup/env.ts).
      { test: { name: "unit", include: ["tests/unit/**/*.test.ts"], environment: "node", setupFiles: [envSetup] } },
      {
        test: {
          name: "components",
          include: ["tests/components/**/*.test.tsx"],
          environment: "jsdom",
          setupFiles: [envSetup, path.join(root, "tests/setup/dom.ts")],
        },
      },
      {
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          environment: "node",
          setupFiles: [envSetup, path.join(root, "tests/setup/integration.ts")],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      // Real Claude / Deepgram / production. Skip themselves without keys; run with `pnpm test:live`.
      {
        test: {
          name: "live",
          include: ["tests/live/**/*.test.ts", "tests/smoke/**/*.test.ts"],
          environment: "node",
          setupFiles: [path.join(root, "tests/setup/live.ts")],
          testTimeout: 180_000,
        },
      },
    ],
  },
});
