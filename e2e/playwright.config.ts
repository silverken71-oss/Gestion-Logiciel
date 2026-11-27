import { defineConfig, devices } from '@playwright/test';

/**
 * Configuration E2E (WP11). Les navigateurs ne sont pas installés par `npm ci`
 * (ignore-scripts) : `npx playwright install --with-deps` en CI dédiée.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: process.env.GS_E2E_BASE_URL ?? 'https://localhost:8443',
    ignoreHTTPSErrors: false,
    trace: 'retain-on-failure',
    // Navigateur préinstallé hors du cache Playwright (CI / environnements sans `playwright install`).
    launchOptions: process.env.GS_E2E_CHROMIUM
      ? { executablePath: process.env.GS_E2E_CHROMIUM }
      : {},
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    {
      name: 'tablette',
      use: { ...devices['iPad (gen 7) landscape'], viewport: { width: 1024, height: 768 } },
    },
  ],
});
