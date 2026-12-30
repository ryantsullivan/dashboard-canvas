#!/usr/bin/env node
// @ts-check
/**
 * Puts every draft into a project folder as a real dashboard, with Claude's own tools, to look at them in the canvas:
 *
 *   cargo build -p dashboard-canvas --bins && pnpm canvas
 *   node evals/open.mjs <new folder>
 *
 * The sentences are only stand-ins. The settings of the charts are not passed on yet,
 * because the tools have no field for them.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Engine } from '../vendor/canvas-design/plugin/engine-client.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
if (!process.argv[2]) throw new Error('Say which new folder they go in.');
const out = resolve(process.argv[2]);
if (existsSync(out)) throw new Error(`${out} is there already.`);
mkdirSync(out, { recursive: true });

/** @param {any} widget */
function sentence(widget) {
  if (widget.type === 'filter') return `Filter by ${widget.title} as a menu`;
  const { metrics, by = [] } = widget.question;
  const names = by.map((/** @type {string} */ field) => /\[(.+)\]/.exec(field)?.[1]);
  const groups = names.length > 0 ? ` by ${names.join(' and ')}` : '';
  return `Show ${metrics.join(', ')}${groups} as ${widget.as}`;
}

const engine = new Engine(join(REPO, 'target/debug/dashboard-canvas-engine'), out, {
  env: { ...process.env, XDG_STATE_HOME: join(out, '.state') },
  web: join(REPO, 'canvas/dist'),
});
await engine.start();
for (const name of readdirSync(HERE)) {
  if (!existsSync(join(HERE, name, 'draft.json'))) continue;
  const draft = JSON.parse(readFileSync(join(HERE, name, 'draft.json'), 'utf8'));
  const path = `${name}.dash`;
  const made = await engine.call('new_dashboard', { path, title: draft.title });
  for (const [n, page] of draft.pages.entries()) {
    const widgets = draft.widgets
      .filter((/** @type {any} */ widget) => widget.page === page.id)
      .map((/** @type {any} */ widget) => ({
        id: widget.id,
        type: widget.type,
        place: widget.place,
        ...(widget.title && { title: widget.title }),
        ...(widget.group && { group: widget.group }),
        ...(widget.words ? { words: widget.words } : { sentence: sentence(widget) }),
      }));
    // A new dashboard has one empty page already.
    const { id } = made.pages[0];
    if (n === 0) await engine.call('change_pages', { path, pages: [{ id, title: page.title }] });
    const where = n === 0 ? { page: id } : { newPage: { title: page.title } };
    await engine.call('add_widgets', { path, ...where, widgets });
  }
  console.log(`${draft.title}: ${made.canvas}`);
}
console.log('Press Ctrl and C to stop.');
