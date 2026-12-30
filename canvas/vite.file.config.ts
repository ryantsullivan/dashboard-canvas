import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { ONE_FILE_BUILD, oneFile } from '@canvas/design/view/one-file';

/** Leaves out the fonts that a dashboard has no text in. */
const withoutUnused = (css: string) =>
  css.replace(/@font-face\s*\{[^}]*(?:Source Serif|JetBrains)[^}]*\}/g, '');

/** Puts in what answers the questions and what draws the charts, compressed. */
function withModules(html: string): string {
  for (const [id, name] of [
    ['module', 'dash_totals'],
    ['charts', 'canvas_chart_wasm'],
  ]) {
    const place = `id="${id}">`;
    if (!html.includes(place)) throw new Error(`The page has no ${place}.`);
    const wasm = readFileSync(new URL(`../crates/dash-page/dist/${name}.wasm`, import.meta.url));
    html = html.replace(place, () => place + gzipSync(wasm, { level: 9 }).toString('base64'));
  }
  return html;
}

// A dashboard as one file, for saving to put its content into: canvas/dist/file.html.
export default defineConfig({
  root: 'file',
  base: './',
  plugins: [react(), oneFile({ name: 'file.html', styles: withoutUnused, page: withModules })],
  build: { outDir: '../dist', emptyOutDir: false, target: 'es2023', ...ONE_FILE_BUILD },
});
