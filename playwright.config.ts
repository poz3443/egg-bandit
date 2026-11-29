import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', timeout: 240000, workers: 1,
  use: { baseURL: 'http://127.0.0.1:5173', trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } },
  webServer: {
    command: 'npm run dev', url: 'http://127.0.0.1:5173', reuseExistingServer: false,
    // Exercise the default local setup; an explicit origin can mask proxy bugs.
    env: { DATABASE_PATH: 'data/e2e.sqlite', PUBLIC_ORIGIN: '' },
  },
});
