import { defineConfig, devices } from "@playwright/test";

// Tests for the serverless demo (docs/DEMO.md). They need no database: each open page creates its
// own, so the tests do not get in each other's way.
const PORT = 4600;
/** The same folder as on GitHub Pages. */
const BASE = "/open-transcriber/";

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

export default defineConfig({
  testDir: "./tests",
  outputDir: "../test-results/demo",
  fullyParallel: true,
  // Each page prepares a whole database: with more at the same time, the computer chokes.
  workers: 3,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${PORT}${BASE}`,
    locale: "pt-PT",
    timezoneId: "Europe/Lisbon",
    screenshot: process.env.TEST_REPORT_DIR ? "on" : "off",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: /phone\.spec/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    { name: "phone", testMatch: /phone\.spec/, use: { ...devices["Desktop Chrome"], ...PHONE } },
    // The other browsers: the main journey (meetings.spec.ts) and, in WebKit (the iPhone's
    // engine), the phone. Only with DEMO_BROWSERS=all, because they need Playwright's Firefox and
    // WebKit installed.
    ...(process.env.DEMO_BROWSERS === "all"
      ? [
          { name: "firefox", testMatch: /meetings/, use: { ...devices["Desktop Firefox"] } },
          { name: "webkit", testMatch: /meetings/, use: { ...devices["Desktop Safari"] } },
          { name: "iphone", testMatch: /phone\.spec/, use: { ...devices["iPhone 13"], ...PHONE } },
        ]
      : []),
  ],
  webServer: {
    command: "pnpm demo:build && pnpm demo:preview",
    cwd: "..",
    env: { DEMO_BASE: BASE },
    url: `http://localhost:${PORT}${BASE}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
