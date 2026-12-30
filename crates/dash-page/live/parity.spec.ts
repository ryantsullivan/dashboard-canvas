// Puts the same requests to the native build and to the module in the browser, and the answers must be the same: every
// question that canvas-design tests its metrics engine with, and every sentence of docs/SENTENCE.md.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { MetricQuestion, MetricTable } from '@canvas/design/metrics';
import { MODEL, tables } from '../../../widgets/demo/data.ts';
import type { SentenceChange } from '../js/index.ts';

const repo = join(import.meta.dirname, '../../..');

type Request = [part: 'metrics' | 'sentences', name: string, args: unknown[], native: object];

const metrics = (op: string, key: string, value: unknown): Request => [
  'metrics',
  op,
  [value],
  { op, [key]: value },
];
const sentence = (op: string, text: string): Request => ['sentences', op, [text], { op, text }];
const change = (text: string, wanted: SentenceChange): Request => [
  'sentences',
  'change',
  [text, wanted],
  { op: 'change', text, change: wanted },
];

interface Fixture {
  model: string[];
  tables: MetricTable[];
  cases: { question: MetricQuestion }[];
}

function ofMetrics(): Request[] {
  const read = (name: string) => {
    const folder = 'vendor/canvas-design/engine/crates/canvas-metrics/tests';
    return JSON.parse(readFileSync(join(repo, folder, name), 'utf8'));
  };
  const sets: Fixture[] = [read('twelve.json'), ...read('random.json')];
  return sets.flatMap(({ model, tables, cases }) => [
    metrics('model', 'text', model.join('\n')),
    ...tables.map((table) => metrics('table', 'table', table)),
    ['metrics', 'check', [], { op: 'check' }] as Request,
    ...cases.flatMap(({ question }) => [
      metrics('ask', 'question', question),
      ...question.metrics.map((metric) =>
        metrics('behind', 'behind', { metric, where: question.where ?? [], limit: 20 }),
      ),
    ]),
  ]);
}

const CHANGES: SentenceChange[] = [
  { add_metric: { metric: 'cost', how: { growth: { ago: { n: 1, unit: 'year' } } } } },
  { set_metric: [0, { metric: 'profit', how: 'share' }] },
  { remove_metric: 0 },
  { move_metric: [1, 0] },
  { add_group: { field: 'Calendar[Month]' } },
  { set_group: [0, { field: 'Shops[Shop]', top: { count: 5, rest: true } }] },
  { remove_group: 0 },
  { move_group: [0, 1] },
  { set_each: { field: 'Shops[Region]' } },
  { set_chart: 'waterfall' },
  { set_chart: null },
  { set_filter: { field: 'Shops[Shop]', is: ['Harbour'] } },
  { replace_filter: [0, { field: 'Calendar[Month]', is: ['2026-01'] }] },
  { remove_filter: 0 },
  { set_total: true },
  { set_order: { metric: [0, 'largest_first'] } },
];

function ofSentences(): Request[] {
  const words = readFileSync(join(repo, 'docs/SENTENCE.md'), 'utf8');
  const said = [...words.matchAll(/```sentence\n(.*?)```/gs)].flatMap(([, block]) =>
    block!.trim().split('\n'),
  );
  const odd = ['', 'Show', 'Show Nothing by Month', 'Show Revenue by Mnth as a pie', 'Show “é” 🙂'];
  // The stack is smaller in a page, so deep formulas count.
  const deep = [50, 500, 5000].flatMap((n) => [
    `Show {${'('.repeat(n)}revenue${')'.repeat(n)}} as a big number`,
    `Show {${'-('.repeat(n)}revenue${')'.repeat(n)}} as a big number`,
    `Show Revenue as a big number for {${'NOT ('.repeat(n)}Sales[Revenue] > 1${')'.repeat(n)}}`,
    `Show {${Array(n).fill('revenue').join(' + ')}} as a big number`,
  ]);
  return [
    metrics('model', 'text', MODEL),
    ...tables().map((table) => metrics('table', 'table', table)),
    ...[...said, ...odd, ...deep].flatMap((text) =>
      ['read', 'pictures', 'draw'].map((op) => sentence(op, text)),
    ),
    ...said.flatMap((text) => CHANGES.map((wanted) => change(text, wanted))),
  ];
}

const line = ([part, , , request]: Request) =>
  `${part === 'metrics' ? 'call' : 'sentence'}\t${JSON.stringify(request)}`;

for (const [what, make, least] of [
  ['the metrics engine', ofMetrics, 300],
  ['the sentences', ofSentences, 500],
] as const) {
  test(`${what} answers in the browser as the native build does`, async ({ page }) => {
    const requests = make();
    expect(requests.length).toBeGreaterThan(least);
    const native = execFileSync(
      'cargo',
      ['run', '--quiet', '--locked', '-p', 'dash-page', '--example', 'wire'],
      { cwd: repo, input: requests.map(line).join('\n'), encoding: 'utf8', maxBuffer: 1 << 28 },
    );
    const expected = native.trimEnd().split('\n');
    expect(expected.length).toBe(requests.length);

    await page.goto('/');
    await page.getByText('Ready').waitFor();
    const found = await page.evaluate(
      async (all) => {
        const module = await window.held.start();
        return all.map(([part, name, args]) =>
          JSON.stringify(window.held.answer(module, part, name, args)),
        );
      },
      requests.map(([part, name, args]) => [part, name, args] as const),
    );
    const differ = requests.flatMap((request, i) => {
      const [a, b] = [JSON.stringify(JSON.parse(expected[i]!)), found[i]];
      return a === b ? [] : [{ request: line(request).slice(0, 300), native: a, browser: b }];
    });
    expect(differ.slice(0, 3)).toEqual([]);
    const refused = expected.filter((one) => one.startsWith('{"error"')).length;
    console.warn(`${requests.length} answers are the same, ${refused} of them a reason why not.`);
  });
}
