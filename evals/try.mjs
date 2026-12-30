// @ts-check
// Puts the files of one request into a new folder, and says how to try it in a real Claude Code session.
//
//   node evals/try.mjs hiring

import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const name = process.argv[2] ?? '';
const all = readdirSync(here).filter((one) => existsSync(join(here, one, 'request.md')));
if (!all.includes(name)) {
  console.error(`Name one of these requests: ${all.join(', ')}.`);
  process.exit(1);
}
const plugin = join(here, '..', 'out', 'plugin');
if (!existsSync(plugin)) {
  console.error('The plugin is not built yet. Run `pnpm plugin` first.');
  process.exit(1);
}
const folder = mkdtempSync(join(tmpdir(), `${name}-`));
cpSync(join(here, name, 'files'), folder, { recursive: true });
console.log(`Run this:

  cd "${folder}"
  claude --plugin-dir "${plugin}"

Then paste this:

${readFileSync(join(here, name, 'request.md'), 'utf8').trim()}
`);
