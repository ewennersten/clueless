import { defineConfig, devices } from '@playwright/test';

/**
 * Screenshots of every screen (pnpm test:screens), against the browser mock like the
 * end-to-end tests. Images go to screens/ for comparing with the design by eye.
 */
export default defineConfig({
  testDir: './tests/screens',
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3118',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:3118',
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
