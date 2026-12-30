#!/usr/bin/env node
// @ts-check
// Builds the vendored metrics engine for the made-up page. Needs `rustup target add wasm32-unknown-unknown`.
import { execFileSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';

const repo = join(import.meta.dirname, '../..');
const target = 'wasm32-unknown-unknown';
// The same folder as the tests of `clicks/`, so it is built once for both.
const folder = join(repo, 'target/metrics');
const args = ['build', '--locked', '--profile', 'page', '-p', 'canvas-metrics-wasm'];
execFileSync('cargo', [...args, '--target', target, '--target-dir', folder], {
  cwd: join(repo, 'vendor/canvas-design/engine'),
  stdio: 'inherit',
});
const built = join(folder, target, 'page/canvas_metrics_wasm.wasm');
copyFileSync(built, join(repo, 'widgets/demo/metrics.wasm'));
