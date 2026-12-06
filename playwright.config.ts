import { randomBytes } from "node:crypto";

import { defineConfig } from "@playwright/test";

import { getTestDatabaseUrl } from "./tests/integration/test-env";
import { midDayTimeZone } from "./tests/support/business-clock";

/**
 * End-to-end tests (pnpm test:e2e). Builds and starts a production server on
 * port 3100 (in .next-e2e, separate from `pnpm dev`) against the TEST
 * database, never the dev database, and runs every test at phone width
 * (360px) and desktop width (1280px).
 */
const testDatabaseUrl = getTestDatabaseUrl();
const PORT = 3100;

/**
 * Midnight-safe runs (tests/support/business-clock.ts): the business time zone
 * for this run is one where it's around midday now, so "today" can't change
 * while the suite runs. Chosen once here and passed on through the
 * environment, so the global setup (Settings row), the browsers and every
 * worker use the same zone. Set E2E_TIME_ZONE yourself to pin one.
 */
process.env.E2E_TIME_ZONE ||= midDayTimeZone();
export const E2E_TIME_ZONE = process.env.E2E_TIME_ZONE;

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  // Playwright's defaults. A production sign-in takes ≈ 0.6 s on the dev machine
  // (bcrypt cost 10, see lib/password.ts); long multi-step flows set their own timeout.
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Browsers in the business zone, like staff in the shop (hydration.spec.ts uses another).
    timezoneId: E2E_TIME_ZONE,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "mobile-360",
      use: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
    },
    { name: "desktop-1280", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    // The Next.js data cache (e.g. cached settings) lives in .next-e2e/cache/fetch-cache and
    // would survive between runs although the database is reset: clear it first.
    command: `node -e "require('fs').rmSync('.next-e2e/cache/fetch-cache',{recursive:true,force:true})" && pnpm exec next build && pnpm exec next start -H 0.0.0.0 -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    // E2E_REUSE_SERVER=1 reuses a server you started yourself (faster debugging).
    reuseExistingServer: process.env.E2E_REUSE_SERVER === "1",
    timeout: 300_000,
    // AUTH_RECHECK_MS: sessions re-read permissions every 3 s instead of every minute,
    // so permissions.spec.ts sees a change without waiting (same code path).
    env: {
      DATABASE_URL: testDatabaseUrl,
      DIRECT_URL: testDatabaseUrl,
      NEXT_DIST_DIR: ".next-e2e",
      AUTH_RECHECK_MS: "3000",
      // Show password (users.spec.ts): a throwaway key per run unless one is set.
      PASSWORD_VAULT_KEY: process.env.PASSWORD_VAULT_KEY || randomBytes(32).toString("base64"),
    },
  },
});
