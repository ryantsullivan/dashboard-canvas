#!/usr/bin/env node
// @ts-check
/**
 * What is particular to this plugin, for the release and check scripts that all canvases share. Those are in
 * vendor/canvas-design/plugin, and canvas.mjs there lists them:
 *
 *   node scripts/plugin.mjs assemble|check|notices|advisories|names|readme|windows-tests|publish
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { run } from '../vendor/canvas-design/plugin/canvas.mjs';

/** @type {import('../vendor/canvas-design/plugin/canvas.mjs').Canvas} */
export const canvas = {
  repo: resolve(import.meta.dirname, '..'),
  name: 'dashboard-canvas',
  builds: [
    ['dashboard-canvas', 'x86_64-unknown-linux-musl'],
    ['dashboard-canvas', 'x86_64-pc-windows-gnu'],
    // The numbers of the page.
    ['dash-page', 'wasm32-unknown-unknown'],
    // The numbers of a saved file.
    ['dash-totals', 'wasm32-unknown-unknown'],
  ],
  // Its own package came without the text, and both are from one repository.
  licenceOf: { 'alloc-stdlib': 'alloc-no-stdlib' },
  windowsTests: ['dashboard-canvas'],
  check: {
    use: async ({ engine, project, expect }) => {
      const made = await engine.call('new_dashboard', { path: 'check.dash', title: 'Check' });
      const page = await fetch(made.canvas);
      const has = page.ok && /<script[^>]+src=/.test(await page.text());
      expect(has, 'the installed engine serves the canvas page');
      const file = readFileSync(join(project, 'check.dash/dashboard.json'), 'utf8');
      expect(JSON.parse(file).title === 'Check', 'it saves a dashboard');
    },
  },
};

if (import.meta.main) await run(canvas);
