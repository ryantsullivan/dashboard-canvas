import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Everything in the page itself, so that it opens from a folder. */
const oneFile: Plugin = {
  name: 'one-file',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const page = bundle['index.html'];
    if (page?.type !== 'asset') return;
    let html = String(page.source);
    for (const [name, part] of Object.entries(bundle)) {
      if (part.type === 'chunk') {
        const code = part.code.replaceAll('</script', '<\\/script');
        html = html.replace(/<script type="module"[^>]*><\/script>/, '');
        html = html.replace('</body>', () => `<script type="module">${code}</script></body>`);
      } else if (name.endsWith('.css')) {
        html = html.replace(
          /<link rel="stylesheet"[^>]*>/,
          () => `<style>${String(part.source)}</style>`,
        );
      } else continue;
      delete bundle[name];
    }
    page.source = html;
  },
};

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react(), oneFile],
  resolve: { alias: { 'y-websocket': join(import.meta.dirname, 'y-websocket.ts') } },
  build: {
    outDir: join(import.meta.dirname, '../../out/alone'),
    emptyOutDir: true,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 10_000,
  },
});
