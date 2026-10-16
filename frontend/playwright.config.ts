import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the browser mock (`pnpm dev` in a plain browser serves
 * the UI with the in-memory command layer and seed data — no Tauri, no Rust).
 */
export default defineConfig({
  testDir: './tests/e2e',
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
