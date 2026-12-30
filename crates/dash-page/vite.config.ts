import { defineConfig } from 'vite';

// A page without anything to see, on which the tests ask the module. It does not ship.
export default defineConfig({
  base: './',
  build: { outDir: '../dist/live', emptyOutDir: true, assetsInlineLimit: 0 },
});
