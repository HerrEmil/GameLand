import { defineConfig, devices } from "@playwright/test";

// GameLand is a screen state-machine shell. `npm run build` copies the site to
// dist/ (content-hashing large assets), and dist/ is exactly what deploys to S3.
// The harness builds first and serves dist/ so the playtest exercises the real
// deployed artifact, not the unhashed source tree.
const PORT = 5052;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./tests/playtest",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // Local runs keep evidence a human can look at: an HTML report in
  // playwright-report/ (never auto-opened) and, under test-results/, a
  // screenshot per test plus a trace for any failure. CI is unchanged.
  reporter: process.env.CI ? [["list"]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: BASE_URL,
    trace: process.env.CI ? "on-first-retry" : "retain-on-failure",
    screenshot: process.env.CI ? "off" : "on",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: `npm run build && node tests/playtest/static-server.mjs dist ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
