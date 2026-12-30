// How long a million rows take in this browser. The rows are like those of scripts/metrics-bench.mjs in canvas-design,
// so that the numbers can be compared, and each question comes from a sentence.
import type { MetricArrays, MetricFilter, MetricTable } from '@canvas/design/metrics';
import { startPage } from '../js/index.ts';

const ROWS = 1_000_000;
/** How often each is asked, with another filter each time, as the engine keeps what it worked out. */
const TIMES = 7;

const MODEL = `link Sales[Shop] -> Shops[Shop]
revenue = SUM(Sales[Revenue]) "Revenue"
average = revenue / SUM(Sales[Orders]) "Average"
items = COUNTUNIQUE(Sales[Item]) "Items"
middle = MEDIAN(Sales[Revenue]) "Middle"`;

const SHOPS = Array.from({ length: 40 }, (_, i) => `Shop ${i}`);
const REGIONS = ['North', 'South', 'East', 'West'];

function sales(): MetricArrays {
  let seed = 7;
  const random = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((seed / 0x80000000) * n);
  };
  const date = new Int32Array(ROWS).map(() => 19723 + random(1090));
  const shop = new Uint32Array(ROWS).map(() => random(40));
  const item = new Uint32Array(ROWS).map(() => random(500));
  const revenue = new BigInt64Array(ROWS).map(() => BigInt(random(100_000)));
  const orders = new Float64Array(ROWS).map(() => 1 + random(9));
  const items = Array.from({ length: 500 }, (_, i) => `Item ${i}`);
  return {
    name: 'Sales',
    rows: ROWS,
    columns: [
      { name: 'Date', kind: 'date', values: date },
      { name: 'Shop', kind: 'text', values: shop, words: SHOPS },
      { name: 'Item', kind: 'text', values: item, words: items },
      { name: 'Revenue', kind: 'decimal', values: revenue },
      { name: 'Orders', kind: 'number', values: orders },
    ],
  };
}

const shops: MetricTable = {
  name: 'Shops',
  columns: [
    { name: 'Shop', kind: 'text', values: SHOPS },
    { name: 'Region', kind: 'text', values: SHOPS.map((_, i) => REGIONS[i % 4]!) },
  ],
};

const ASKED: Record<string, (i: number) => string> = {
  'by month, another shop': (i) => `Show Revenue by Month as lines for Shop "Shop ${i}"`,
  'by month, another region': (i) =>
    `Show Revenue by Month as lines for Region "${REGIONS[i % 4]}" and Shop not "Shop ${i}"`,
  'by shop, another item': (i) => `Show Revenue by Shop as bars for Item "Item ${i}"`,
  'by shop, over another amount': (i) =>
    `Show Revenue by Shop as bars for {Sales[Revenue] > ${100 + i}}`,
  'by shop, from another day': (i) =>
    `Show Average by Shop as bars for Date from 2025-01-${10 + i} to 2025-06-30`,
  'against last year': (i) =>
    `Show Revenue and Revenue (last year) by Month as lines for Shop "Shop ${10 + i}"`,
  'the last 28 days': (i) =>
    `Show Revenue (last 28 days) by Date as lines for Shop "Shop ${20 + i}"`,
  'different items': (i) => `Show Items by Shop as bars for Date after 2025-02-${10 + i}`,
  medians: (i) => `Show Middle by Shop as bars for Date after 2025-03-${10 + i}`,
  'five of 500 and the rest': (i) =>
    `Show Revenue by Item (top 5 and the rest) as bars for Date after 2025-04-${10 + i}`,
};

const TWELVE = [
  'Show Revenue as a big number',
  'Show Average as a big number',
  'Show Items as a big number',
  'Show Revenue (growth from last year) by Month as columns',
  'Show Revenue by Month as lines',
  'Show Revenue by Region as bars',
  'Show Average by Month as lines',
  'Show Revenue by Item (top 5 and the rest) as bars',
  'Show Revenue by Month and Region as stacked columns',
  'Show Revenue (share of total) by Region as a doughnut',
  'Show Items by Shop as bars',
  'Show Revenue, Average and Items by Shop as a table, with a total',
];

/** In milliseconds: the first time, the middle one and the slowest. */
export type Measured = Record<string, { first: number; middle: number; most: number }>;

export async function measure(wasm: string): Promise<Measured> {
  const taken: Record<string, number[]> = {};
  const time = <T>(name: string, work: () => T): T => {
    const start = performance.now();
    const made = work();
    (taken[name] ??= []).push(performance.now() - start);
    return made;
  };
  const bytes = await (await fetch(wasm)).arrayBuffer();
  const start = performance.now();
  const { metrics, sentences } = await startPage(await WebAssembly.compile(bytes));
  taken['the module starts'] = [performance.now() - start];

  const table = sales();
  time('a million rows go in', () => metrics.load(table));
  metrics.table(shops);
  metrics.model(MODEL);

  const show = (said: string, where: MetricFilter[] = []) => {
    const { question } = sentences.draw(said);
    return metrics.ask({ ...question, where: [...(question.where ?? []), ...where] });
  };
  time('the first question', () => show('Show Revenue by Month as lines'));
  for (let i = 0; i < TIMES; i++) {
    for (const [name, said] of Object.entries(ASKED)) {
      const answer = time(name, () => show(said(i)));
      if (!answer.rows.length) throw new Error(`${name} has no rows`);
      // Let the browser breathe, so that what one question leaves behind does not count for the next.
      await new Promise((done) => setTimeout(done));
    }
    time('a sentence is changed', () =>
      sentences.change(TWELVE[4]!, { add_group: { field: 'Shops[Region]' } }),
    );
    // One press on a filter, and all twelve widgets of a page follow.
    time('twelve widgets after a filter', () => {
      const where = [{ field: 'Shops[Shop]', is: SHOPS.slice(i, i + 20) }];
      for (const said of TWELVE) show(said, where);
    });
  }
  return Object.fromEntries(
    Object.entries(taken).map(([name, all]) => {
      const sorted = [...all].sort((a, b) => a - b);
      return [name, { first: all[0]!, middle: sorted[all.length >> 1]!, most: sorted.at(-1)! }];
    }),
  );
}
