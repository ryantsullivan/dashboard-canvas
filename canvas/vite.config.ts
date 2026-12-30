import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The page that ships with the plugin: `pnpm canvas` builds it into canvas/dist.
export default defineConfig({
  // Another canvas's engine may serve the page, at /k/dashboard/.
  base: './',
  plugins: [react()],
  // Everything the page needs ships with it, fonts and icons too.
  build: { outDir: 'dist', assetsInlineLimit: 0 },
});
