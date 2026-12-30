import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// A made-up page to try the widgets on. It does not ship: the canvas builds the widgets into its own page.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
