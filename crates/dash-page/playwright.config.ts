import { defineConfig } from '@playwright/test';

// The module in a real browser. `pnpm test:page` builds it first.
export default defineConfig({
  testDir: 'live',
  // One at a time, so that nothing else runs while the speed is measured.
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  timeout: 120_000,
  webServer: {
    command:
      'node node_modules/vite/bin/vite.js preview live --config vite.config.ts --host 127.0.0.1 --port 4483 --strictPort',
    url: 'http://127.0.0.1:4483',
    reuseExistingServer: false,
  },
  use: {
    baseURL: 'http://127.0.0.1:4483',
    browserName: 'chromium',
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
});
