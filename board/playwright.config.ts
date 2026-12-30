import { defineConfig } from '@playwright/test';

// The board on its made-up page. `pnpm test:live` builds that first.
export default defineConfig({
  testDir: 'live',
  // The times of the frames are measured here, so nothing else runs beside a test.
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  webServer: {
    command:
      'node node_modules/vite/bin/vite.js preview demo --config vite.config.ts --host 127.0.0.1 --port 4481 --strictPort',
    url: 'http://127.0.0.1:4481',
    reuseExistingServer: false,
  },
  use: {
    baseURL: 'http://127.0.0.1:4481',
    browserName: 'chromium',
    viewport: { width: 1280, height: 800 },
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
});
