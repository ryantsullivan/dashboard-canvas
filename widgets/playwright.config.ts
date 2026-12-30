import { defineConfig } from '@playwright/test';

// The widgets on their made-up page. `pnpm test:live` builds that first.
export default defineConfig({
  testDir: 'live',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  webServer: {
    command:
      'node node_modules/vite/bin/vite.js preview demo --config vite.config.ts --host 127.0.0.1 --port 4482 --strictPort',
    url: 'http://127.0.0.1:4482',
    reuseExistingServer: false,
  },
  use: {
    baseURL: 'http://127.0.0.1:4482',
    browserName: 'chromium',
    viewport: { width: 1280, height: 800 },
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
});
