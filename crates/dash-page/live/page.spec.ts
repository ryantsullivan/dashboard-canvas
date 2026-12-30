import { expect, test } from '@playwright/test';
import type { MetricTable } from '@canvas/design/metrics';

const MODEL = `link Sales[Shop] -> Shops[Shop]
revenue = SUM(Sales[Revenue]) "Revenue" currency
orders = COUNT(Sales) "Orders"`;
const DAYS = ['2025-01-10', '2026-01-10', '2026-01-31', '2026-02-05'];
const TABLES: MetricTable[] = [
  {
    name: 'Shops',
    columns: [
      { name: 'Shop', kind: 'text', values: ['Old Mill', 'Harbor'] },
      { name: 'Region', kind: 'text', values: ['North', 'South'] },
    ],
  },
  {
    name: 'Sales',
    columns: [
      { name: 'Date', kind: 'date', values: DAYS },
      { name: 'Shop', kind: 'text', values: ['Old Mill', 'Old Mill', 'Harbor', 'Old Mill'] },
      { name: 'Revenue', kind: 'decimal', values: [100, 120, 180.5, 80] },
    ],
  },
];

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByText('Ready').waitFor();
});

test('a field is dropped on a number, and a bar that comes is pressed', async ({ page }) => {
  const seen = await page.evaluate(
    async ([model, tables]) => {
      const { metrics, sentences } = await window.held.start();
      metrics.model(model);
      for (const table of tables) metrics.table(table);

      const number = sentences.read('show revenue as a big number');
      const bars = sentences.change(number.text, { add_group: { field: 'Shops[Shop]' } });
      const drawing = sentences.draw(bars.text);
      const answer = metrics.ask(drawing.question);
      // The value of a bar goes back as it came.
      const next = sentences.change('Show Revenue by Year as columns', {
        set_filter: { field: 'Shops[Shop]', is: [answer.rows[0]![0]!] },
      });
      const years = metrics.ask(sentences.draw(next.text).question);
      return {
        number: [number.text, metrics.ask(sentences.draw(number.text).question).rows],
        bars: [bars.text, drawing.columns.map((column) => column.role), answer.rows],
        next: [next.text, years.rows.map((row) => row[1])],
      };
    },
    [MODEL, TABLES] as const,
  );
  const rows = [
    ['Harbor', 180.5],
    ['Old Mill', 300],
  ];
  // Harbor sold nothing in 2025, which is a gap and not 0.
  expect(seen).toEqual({
    number: ['Show Revenue as a big number', [[480.5]]],
    bars: ['Show Revenue by Shop as bars', ['category', 'value'], rows],
    next: ['Show Revenue by Year as columns for Shop "Harbor"', [null, 180.5]],
  });
});

test('two dashboards beside each other keep their own numbers', async ({ page }) => {
  const seen = await page.evaluate(
    async ([model, tables]) => {
      const [one, other] = [await window.held.start(), await window.held.start()];
      one.metrics.model(model);
      for (const table of tables) one.metrics.table(table);
      const text = 'Show Orders as a big number';
      return [
        one.metrics.ask(one.sentences.draw(text).question).rows,
        window.held.answer(other, 'sentences', 'draw', [text]),
      ];
    },
    [MODEL, TABLES] as const,
  );
  expect(seen[0]).toEqual([[4]]);
  expect(seen[1]).toMatchObject({ error: { code: 'unknown_metric' } });
});

test('the page hears which date each table goes by', async ({ page }) => {
  const dates = await page.evaluate(
    async ([model, tables]) => {
      const { metrics } = await window.held.start();
      metrics.model(model);
      for (const table of tables) metrics.table(table);
      return metrics.dates();
    },
    [MODEL, TABLES] as const,
  );
  expect(dates).toEqual({ Sales: 'Sales[Date]' });
});

test('a table comes in pieces, and one that is too large says so', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const page = await window.held.start();
    page.metrics.model('revenue = SUM(Sales[Revenue])');
    const columns = [{ name: 'Revenue', kind: 'number', values: 'f64' }];
    const head = new TextEncoder().encode(JSON.stringify({ name: 'Sales', rows: 3, columns }));
    const all = new Uint8Array(4 + head.length + 24);
    new DataView(all.buffer).setUint32(0, head.length, true);
    all.set(head, 4);
    all.set(new Uint8Array(Float64Array.of(1, 2, 3.5).buffer), 4 + head.length);
    async function* pieces() {
      for (let at = 0; at < all.length; at += 7) yield all.subarray(at, at + 7);
    }
    await page.take(all.length, pieces());
    const { rows } = page.metrics.ask({ metrics: ['revenue'] });
    // No module can hold 4 GB beside what it has.
    const failed = await page
      .take(2 ** 32 - 70_000, pieces())
      .catch((error: Error) => error.message);
    return { rows, failed };
  });
  expect(seen.rows).toEqual([[6.5]]);
  expect(seen.failed).toContain('The data is too large for this browser.');
});
