#!/usr/bin/env node
// @ts-check
/**
 * Puts the questions of every request to the metrics engine and writes `input.json`, which has the questions with
 * their answers. That is what `dash-draft` gets. Needed after a change to a request, its files or its questions:
 *
 *   cargo build --release -p canvas-metrics --example wire      in the `engine` folder of canvas-design
 *   node evals/answers.mjs <canvas-design>/engine/target/release/examples/wire
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ask } from './metrics.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const wire = process.argv[2];
if (!wire) throw new Error('Say where the `wire` example of canvas-metrics is.');

/** The most values of a field that are passed on. The count is always the whole. */
const MOST_VALUES = 40;

/** @param {any} group */
const isTime = (group) => typeof group !== 'string' || group.startsWith('Calendar[');

for (const name of readdirSync(HERE)) {
  const folder = join(HERE, name);
  if (!existsSync(join(folder, 'asked.json'))) continue;
  const { model, ...asked } = JSON.parse(readFileSync(join(folder, 'asked.json'), 'utf8'));

  /** @type {string[]} */
  const metrics = [
    ...new Set(asked.questions.flatMap((/** @type {any} */ one) => one.question.metrics)),
  ];
  const described = ask(
    wire,
    folder,
    model,
    metrics.map((metric) => ({ op: 'describe', metric })),
  );
  /** @type {Map<string, string[]>} */
  const fieldsOf = new Map(
    metrics.map((metric, n) => {
      const one = described[n];
      if ('error' in one) throw new Error(`${name}, ${metric}: ${one.error.message}`);
      if (one.ok.problem) throw new Error(`${name}, ${metric}: ${one.ok.problem.message}`);
      return [metric, one.ok.fields];
    }),
  );

  // The total says whether the parts add up, and the empty periods whether a line has gaps.
  const answers = ask(
    wire,
    folder,
    model,
    asked.questions.map((/** @type {any} */ { question }) => ({
      op: 'ask',
      question: { ...question, total: true, every_period: (question.by ?? []).some(isTime) },
    })),
  );
  const questions = asked.questions.map((/** @type {any} */ one, /** @type {number} */ n) => {
    const answer = answers[n];
    if ('error' in answer) throw new Error(`${name}, "${one.asks}": ${answer.error.message}`);
    const [first, ...others] = one.question.metrics.map((/** @type {string} */ metric) =>
      fieldsOf.get(metric),
    );
    const fields = first.filter((/** @type {string} */ field) =>
      others.every((/** @type {string[]} */ other) => other.includes(field)),
    );
    return { ...one, fields, answer: answer.ok };
  });

  const fields = [...new Set(metrics.flatMap((metric) => fieldsOf.get(metric) ?? []))];
  // A metric that counts only some rows does not have every value, so all of them are asked.
  const pairs = fields.flatMap((field) =>
    metrics.flatMap((metric) => (fieldsOf.get(metric)?.includes(field) ? [{ field, metric }] : [])),
  );
  const values = ask(
    wire,
    folder,
    model,
    pairs.map(({ field, metric }) => ({ op: 'ask', question: { metrics: [metric], by: [field] } })),
  );
  // The tables that others link to, such as a list of shops.
  const linked = [...JSON.stringify(model).matchAll(/-> (\w+)\[/g)].map((found) => found[1]);
  const facts = fields.map((field) => {
    let sorts = linked.includes(field.split('[')[0]);
    const lists = pairs.flatMap((pair, n) => {
      if (pair.field !== field) return [];
      const answer = values[n];
      if ('error' in answer) throw new Error(`${name}, ${field}: ${answer.error.message}`);
      const all = answer.ok.rows.map((/** @type {any[]} */ row) => row[0]);
      if (all.includes(null)) sorts = false;
      return [all.filter((/** @type {any} */ value) => value !== null)];
    });
    const most = lists.reduce((one, two) => (two.length > one.length ? two : one));
    return { field, count: most.length, values: most.slice(-MOST_VALUES), ...(sorts && { sorts }) };
  });

  // The last day that each metric has something for. A target often goes on after the sales have ended.
  const dated = metrics.filter((metric) => fieldsOf.get(metric)?.includes('Calendar[Date]'));
  const ends = ask(
    wire,
    folder,
    model,
    dated.map((metric) => ({ op: 'ask', question: { metrics: [metric], by: ['Calendar[Date]'] } })),
  );
  const lastDay = Object.fromEntries(
    dated.flatMap((metric, n) => {
      const answer = ends[n];
      if ('error' in answer) throw new Error(`${name}, ${metric}: ${answer.error.message}`);
      const last = answer.ok.rows.findLast(
        (/** @type {any[]} */ row) => typeof row[1] === 'number',
      );
      return last ? [[metric, last[0]]] : [];
    }),
  );

  // One line for each, since nobody edits this file and an answer is long.
  const lines = (/** @type {any[]} */ list) =>
    list.map((one) => `    ${JSON.stringify(one)}`).join(',\n');
  const { questions: _, ...rest } = asked;
  // Those that the model puts in an order.
  const ordered = model.flatMap(
    (/** @type {string} */ line) => /^stages (\S+\[[^\]]+\])/.exec(line)?.[1] ?? [],
  );
  const head = JSON.stringify({ ...rest, ...(ordered.length && { ordered }), lastDay }).slice(
    1,
    -1,
  );
  writeFileSync(
    join(folder, 'input.json'),
    `{\n  ${head},\n  "questions": [\n${lines(questions)}\n  ],\n  "fields": [\n${lines(facts)}\n  ]\n}\n`,
  );
  console.log(`${name}: ${questions.length} questions, ${fields.length} fields`);
}
