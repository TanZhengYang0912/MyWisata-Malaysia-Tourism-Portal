import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  // E2E flows share the local Next.js server and seeded catalogue.
  workers: 1,
  retries: 1,
  reporter: 'list',
  use: {
    baseURL,
    // E2E sessions may be bootstrapped by either demo auth or the Trip fixture.
    // Keep traces off so a retry never records cookies or one-time session URLs.
    trace: 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'npm run dev',
    url: baseURL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
