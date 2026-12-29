import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";
import { DEMO_REQUEST_TO, E2E_OUTBOX } from "./tests/e2e/constants";

// A port of its own (3300), so it does not clash with dev (3001).
const PORT = 3300;
const BASE_URL = `http://localhost:${PORT}`;

if (!process.env.TEST_DATABASE_URL?.includes("_test")) {
  throw new Error("The end-to-end tests need TEST_DATABASE_URL (a database ending in _test).");
}

export default defineConfig({
  testDir: "./tests/e2e",
  // Resets and seeds the test database before anything else (never the development one).
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  workers: 4,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: BASE_URL,
    locale: "pt-PT",
    timezoneId: "Europe/Lisbon",
    trace: "on-first-retry",
  },
  // Desktop by default; the phone has its own tests (mobile.spec.ts).
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
  // Production build on a port of its own, connected to the test database, with its own email
  // outbox and without the per-IP limits (every request comes from the same place).
  webServer: {
    command: `pnpm build && pnpm start --port ${PORT}`,
    url: `${BASE_URL}/pt/entrar`,
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      BETTER_AUTH_URL: BASE_URL,
      BETTER_AUTH_TRUSTED_ORIGINS: BASE_URL,
      RESEND_API_KEY: "",
      EMAIL_OUTBOX_FILE: E2E_OUTBOX,
      DEMO_REQUEST_TO,
      // Files (logo) in a folder separate from the development one.
      STORAGE_DIR: ".storage/e2e",
      AUTH_IP_RATE_LIMIT: "off",
      // Simulated Recall.ai, fast: each status takes 0.4 s; it records for 12 s and leaves by
      // itself (the panel asks every 5 s: there must be time to see "Recording").
      RECALL_MODE: "simulated",
      ANTHROPIC_MODE: "simulated",
      // Leaked passwords without network: only the ones in SIMULATED_LEAKED count.
      PWNED_PASSWORDS_MODE: "simulated",
      RECALL_API_KEY: "",
      RECALL_SIMULATED_STEP_MS: "400",
      RECALL_SIMULATED_RECORD_MS: "12000",
    },
  },
});
