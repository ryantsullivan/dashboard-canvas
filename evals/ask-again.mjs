#!/usr/bin/env node
// @ts-check
/**
 * Asks the metrics engine every question of every draft, as the page would: first with the filters as they start, and
 * then with each value of each filter. The rules change questions, so this shows that all of them can still be asked, and
 * that no filter empties a page or breaks a number.
 *
 *   node evals/ask-again.mjs <canvas-design>/engine/target/release/examples/wire
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ask } from './metrics.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const wire = process.argv[2];
if (!wire) throw new Error('Say where the `wire` example of canvas-metrics is.');

/** @param {string} path */
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
let bad = 0;

for (const name of readdirSync(HERE)) {
  const folder = join(HERE, name);
  if (!existsSync(join(folder, 'draft.json'))) continue;
  const { model } = read(join(folder, 'asked.json'));
  const { fields } = read(join(folder, 'input.json'));
  const { widgets } = read(join(folder, 'draft.json'));
  /** @type {any[]} */
  const data = widgets.filter((/** @type {any} */ one) => one.type === 'data');
  /** @type {any[]} */
  const filters = widgets.filter((/** @type {any} */ one) => one.type === 'filter');

  /** Every filter as it starts, but for one that has another value. @param {any} [other] @param {any} [value] */
  const set = (other, value) =>
    filters.flatMap((filter) => {
      const now = filter === other ? value : filter.set;
      return now === undefined ? [] : [{ field: filter.field, is: [now] }];
    });
  const states = [{ called: 'as it starts', where: set() }];
  for (const filter of filters) {
    const known = fields.find((/** @type {any} */ one) => one.field === filter.field);
    for (const value of known.values) {
      states.push({ called: `${filter.title} ${value.name ?? value}`, where: set(filter, value) });
    }
  }
  const asked = states.flatMap(({ called, where }) =>
    data.map((widget) => ({
      called,
      widget,
      question: { ...widget.question, where: [...(widget.question.where ?? []), ...where] },
    })),
  );
  const answers = ask(
    wire,
    folder,
    model,
    asked.map(({ question }) => ({ op: 'ask', question })),
  );
  /** @type {Map<string, string[]>} */
  const said = new Map();
  asked.forEach(({ called, widget }, n) => {
    const answer = answers[n];
    const groups = widget.question.by?.length ?? 0;
    const metrics = widget.question.metrics;
    /** @param {string} what */
    const say = (what) => {
      const line = `${called === 'as it starts' ? 'WRONG' : 'note '} ${widget.id}: ${what}`;
      said.set(line, [...(said.get(line) ?? []), called]);
      if (called === 'as it starts') bad++;
    };
    if ('error' in answer) {
      bad++;
      return say(answer.error.message);
    }
    metrics.forEach((/** @type {string} */ metric, /** @type {number} */ at) => {
      const values = answer.ok.rows.map((/** @type {any[]} */ row) => row[groups + at]);
      const error = values.find((/** @type {any} */ value) => value?.error)?.error;
      if (error) say(`${metric} is ${error}`);
      else if (values.every((/** @type {any} */ value) => value === null))
        say(`${metric} is blank`);
    });
  });
  console.log(`${name}: ${asked.length} questions, ${states.length} ways to filter`);
  for (const [line, when] of said) console.log(`  ${line} (${when.join(', ')})`);
}
if (bad > 0) {
  console.error(`${bad} questions do not work.`);
  process.exitCode = 1;
}
