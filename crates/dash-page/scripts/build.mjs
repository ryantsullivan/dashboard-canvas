// Builds the module of the canvas, the smaller one that goes into a saved file, and the one that draws the charts of both,
// into dist/. They are `@dashboard-canvas/dash-page/module.wasm`, `file.wasm` and `charts.wasm`. It needs `rustup target add wasm32-unknown-unknown` once.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** What to build, and the room for it in bytes. The metrics engine alone may have 1 MB. */
const MODULES = [
  { crate: 'dash-page', most: 1_450_000, args: [] },
  { crate: 'dash-totals', most: 1_300_000, args: ['--no-default-features'] },
  // The shared chart code is in the workspace of the vendored engine, with a lockfile of its own.
  { crate: 'canvas-chart-wasm', most: 650_000, args: [], from: 'vendor/canvas-design/engine' },
];

const here = join(import.meta.dirname, '..');
const repo = join(here, '../..');
const target = 'wasm32-unknown-unknown';
// The folder in which the tests of `clicks/` and `widgets/` build the metrics engine.
const folder = join(repo, 'target/metrics');
mkdirSync(join(here, 'dist'), { recursive: true });
for (const { crate, most, args, from = '.' } of MODULES) {
  const build = ['build', '--locked', '--profile', 'page', '-p', crate, '--lib', ...args];
  execFileSync('cargo', [...build, '--target', target, '--target-dir', folder], {
    cwd: join(repo, from),
    stdio: 'inherit',
  });
  const name = `${crate.replaceAll('-', '_')}.wasm`;
  const built = join(folder, target, 'page', name);
  const bytes = readFileSync(built);
  copyFileSync(built, join(here, 'dist', name));
  console.warn(`${name} is ${bytes.length} bytes, and ${gzipSync(bytes).length} compressed.`);
  if (bytes.length > most) {
    console.error(
      `It may have ${most} bytes. Look for what made it larger, or change this number.`,
    );
    process.exit(1);
  }
}
