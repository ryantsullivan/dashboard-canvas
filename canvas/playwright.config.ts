import { defineConfig } from '@playwright/test';

const PORT = 4791;

/**
 * Two kinds of tests, both run by `pnpm test:live`:
 * - `live/`: the built page against a real engine. First run `cargo build && pnpm canvas`.
 * - `frame/`: the frame around a made-up dashboard (`demo/`), for what no engine has yet.
 */
export default defineConfig({
  // Each test of `live/` starts an engine of its own, on its own project folder.
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    browserName: 'chromium',
    viewport: { width: 1280, height: 800 },
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
  projects: [
    { name: 'live', testDir: 'live' },
    { name: 'frame', testDir: 'frame', use: { baseURL: `http://127.0.0.1:${PORT}` } },
  ],
  webServer: {
    command: `pnpm exec vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/demo/`,
    reuseExistingServer: false,
  },
});
