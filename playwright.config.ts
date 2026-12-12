import { defineConfig, devices } from "@playwright/test";
import { randomBytes } from "node:crypto";
import path from "node:path";

// Fresh test-only secrets per run; set on process.env so the workers inherit the same values.
process.env.E2E_APP_PASSWORD ??= `e2e-${randomBytes(9).toString("hex")}`;
process.env.E2E_SESSION_SECRET ??= randomBytes(32).toString("hex");

const PORT = Number(process.env.E2E_PORT ?? 3100);
const DB_PORT = Number(process.env.E2E_DB_PORT ?? 54329);
const baseURL = `http://localhost:${PORT}`;
const wav = path.join(__dirname, "tests/fixtures/answer.wav");

const appEnv = {
  DATABASE_URL: `postgres://postgres@127.0.0.1:${DB_PORT}/postgres`,
  E2E_FAKES: "1",
  APP_PASSWORD: process.env.E2E_APP_PASSWORD,
  SESSION_SECRET: process.env.E2E_SESSION_SECRET,
  NEXT_DIST_DIR: ".next-e2e",
  ANTHROPIC_API_KEY: "",
  DEEPGRAM_API_KEY: "",
  NEXT_TELEMETRY_DISABLED: "1",
};

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1, // one shared database
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: { baseURL, trace: "retain-on-failure", locale: "cs-CZ", timezoneId: "Europe/Prague" },
  webServer: [
    {
      command: "pnpm exec tsx tests/e2e/db-server.mts",
      port: DB_PORT,
      reuseExistingServer: false,
      env: { E2E_DB_PORT: String(DB_PORT) },
      timeout: 60_000,
    },
    {
      command: `pnpm exec next build && pnpm exec next start -p ${PORT}`,
      url: `${baseURL}/login`,
      reuseExistingServer: false,
      env: appEnv,
      timeout: 300_000,
    },
  ],
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop-chromium",
      dependencies: ["setup"],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        storageState: "tests/e2e/.auth/owner.json",
        permissions: ["microphone"],
        launchOptions: {
          args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${wav}`],
        },
      },
    },
    {
      // iPhone emulation in WebKit: text flows, layout and stats (no fake microphone there).
      name: "iphone-webkit",
      dependencies: ["setup"],
      testIgnore: [/voice\.spec\.ts/, /errors\.spec\.ts/],
      use: { ...devices["iPhone 15"], storageState: "tests/e2e/.auth/owner.json" },
    },
  ],
});
