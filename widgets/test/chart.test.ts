import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MetricAnswer, MetricValue } from '@canvas/design/metrics';
import { chartOf, crossed, excelCode, nested, settingName } from '../src/chart.ts';

const month = (m: number, days: number): MetricValue => {
  const two = String(m).padStart(2, '0');
  return {
    from: `2026-${two}-01`,
    to: `2026-${two}-${days}`,
    name: `Month ${m} 2026`,
  } as MetricValue;
};
const [may, june] = [month(5, 31), month(6, 30)];
const answer = (rows: MetricValue[][], more: Partial<MetricAnswer> = {}): MetricAnswer =>
  ({
    columns: [
      { field: { name: 'Calendar[Month]' } },
      { field: { name: 'Shops[Region]' } },
      { metric: { name: 'Revenue', format: { kind: 'currency' }, good: 'up' } },
    ],
    rows,
    more: 0,
    notes: [],
    ...more,
  }) as unknown as MetricAnswer;
const roles = (...names: string[]) => names.map((role, i) => ({ role, label: `Column ${i}` }));
const drawn = { kind: 'column', base: {}, own: {} };

test('an answer by two fields has a series for each value of the second, and gaps stay blank', () => {
  const { asked, grid, about } = chartOf(
    answer([
      [may, 'North', 5000],
      [may, 'South', 3000],
      [june, 'South', 2000],
    ]),
    { ...drawn, columns: roles('category', 'series', 'value') },
  );
  assert.deepEqual(
    asked.data.categories.map(({ name }) => name),
    ['2026-05', '2026-06'],
  );
  assert.deepEqual(
    asked.data.series.map(({ name, values }) => [name, values]),
    [
      ['North', [5000, null]],
      ['South', [3000, 2000]],
    ],
  );
  // What a click on a mark is about.
  assert.deepEqual(grid, [
    [0, 1],
    [undefined, 2],
  ]);
  assert.deepEqual(about, [0]);
});

test('a number that could not be worked out is no number in the chart', () => {
  const { asked } = chartOf(
    answer([[may, 'North', { error: 'no_data' } as unknown as MetricValue]]),
    {
      ...drawn,
      columns: roles('category', 'series', 'value'),
    },
  );
  assert.deepEqual(asked.data.series[0]!.values, [{ error: 'no_data' }]);
});

test('a period that is not over is marked, and a reader is told once', () => {
  const rows = [
    [may, 'North', 5000],
    [june, 'North', 2000],
  ];
  const { asked, notes } = chartOf(answer(rows), {
    ...drawn,
    columns: roles('category', 'series', 'value'),
    ends: { Revenue: '2026-06-17' },
  });
  assert.deepEqual(
    asked.data.categories.map(({ partial }) => partial),
    [undefined, true],
  );
  assert.deepEqual(notes, [
    { short: 'Data to 17 Jun', all: ['Month 6 2026 has data up to 17 Jun 2026.'] },
  ]);
});

test('a waterfall ends in the total, and says so when the steps do not come to it', () => {
  const rows = [
    ['North', null, 5],
    ['South', null, 3],
  ];
  const given = { ...drawn, kind: 'waterfall', columns: roles('category', 'none', 'value') };
  const sum = chartOf(answer(rows, { total: [null, null, 8] }), given);
  assert.deepEqual(sum.asked.data.series[0]!.values, [5, 3, 8]);
  assert.equal(sum.asked.data.categories.at(-1)!.total, true);
  assert.deepEqual(sum.notes, []);
  const rate = chartOf(answer(rows, { total: [null, null, 4] }), given);
  assert.match(rate.notes[0] as string, /do not add up/);
});

test('a cross-tab has its columns in the order of time, also where the first row has gaps', () => {
  const {
    answer: table,
    looks,
    grid,
  } = crossed(
    answer([
      ['North', june, 2],
      ['South', may, 3],
      ['South', june, 4],
    ]),
    roles('category', 'series', 'value'),
  );
  assert.deepEqual(
    looks.slice(1).map(({ label }) => label),
    ['Month 5 2026', 'Month 6 2026'],
  );
  assert.deepEqual(table.rows, [
    ['North', null, 2],
    ['South', 3, 4],
  ]);
  assert.deepEqual(grid, [
    [undefined, 0],
    [1, 2],
  ]);
});

test('a stage that the first rows do not have stands where the others have it', () => {
  const names = (rows: MetricValue[][]) =>
    chartOf(answer(rows), {
      ...drawn,
      columns: roles('category', 'series', 'value'),
    }).asked.data.series.map(({ name }) => name);
  const jobs: MetricValue[][] = [
    ['Baker', 'Applied', 9],
    ['Baker', 'Hired', 1],
    ['Driver', 'Applied', 7],
    ['Driver', 'Offer', 2],
    ['Driver', 'Hired', 1],
  ];
  assert.deepEqual(names(jobs), ['Applied', 'Offer', 'Hired']);
  // Rows by size have no order in common, so they stay as they were found.
  const bySize = [jobs[0]!, jobs[1]!, ['Cook', 'Hired', 5], ['Cook', 'Applied', 2]];
  assert.deepEqual(names(bySize), ['Applied', 'Hired']);
});

test('values, formats and settings are called what the chart code calls them', () => {
  assert.equal(settingName(may), '2026-05');
  assert.equal(
    settingName({ from: '2026-01-01', to: '2026-12-31', name: '2026' } as MetricValue),
    '2026',
  );
  assert.equal(settingName('North'), 'North');
  assert.equal(excelCode({ kind: 'percent', places: 1 }, [0.5]), '0.0%');
  assert.equal(excelCode({ kind: 'currency', places: 0 }, [5], '€'), '"€"#,##0');
  // What is cleared in the live document is an empty text.
  assert.deepEqual(nested({ 'value.max': 5, 'value.min': '', sort: 'up' }), {
    value: { max: 5 },
    sort: 'up',
  });
});

test('small charts share their series and their months, and the page counts their categories through', () => {
  const each = (kind: string, rows: MetricValue[][], more = {}) =>
    chartOf(answer(rows), {
      ...{ ...drawn, kind, ...more },
      columns: roles('category', 'each', 'value'),
    });
  const {
    grid,
    about,
    each: small,
  } = each('column', [
    [june, 'North', 1],
    [may, 'South', 2],
    [june, 'South', 3],
  ]);
  assert.deepEqual(
    small!.map(({ name, from, asked: { data } }) => [name, from, data.series[0]!.values]),
    [
      ['North', 0, [null, 1]],
      ['South', 2, [2, 3]],
    ],
  );
  assert.deepEqual(grid, [[undefined], [0], [1], [2]]);
  assert.deepEqual(about, [0, 1]);
  assert.equal(small![0]!.asked.data.eachField, 'Shops[Region]');

  // A name stands only where it has something, and each waterfall ends at its own total.
  const totals = answer([]);
  totals.rows = [
    ['South', 9],
    ['North', 4],
  ] as MetricValue[][];
  const falls = each(
    'waterfall',
    [
      ['Harbour', 'North', 4],
      ['Quarry', 'South', 9],
    ],
    { totals },
  );
  assert.deepEqual(
    falls.each!.map(({ asked: { data } }) => data.categories.map(({ text }) => text)),
    [
      ['Harbour', 'Total'],
      ['Quarry', 'Total'],
    ],
  );
  assert.deepEqual(
    falls.each!.map(({ asked: { data } }) => data.series[0]!.values),
    [
      [4, 4],
      [9, 9],
    ],
  );
  assert.deepEqual(falls.notes, []);

  const many = Array.from({ length: 30 }, (_, i) => [may, `Region ${i}`, i] as MetricValue[]);
  const most = each('column', many);
  assert.equal(most.each!.length, 24);
  assert.deepEqual(most.notes, ['These are the first 24 of 30 small charts.']);
});

test('bars in groups have the same places in each group, and a shop only one in its own region', () => {
  const columns = roles('category', 'group', 'value');
  const both = (rows: MetricValue[][]) =>
    chartOf(answer(rows), { ...drawn, columns, base: { stack: 'stacked' } });
  const { asked, grid, about } = both([
    [may, 'Online', 1],
    [june, 'Shop', 2],
    [june, 'Online', 3],
  ]);
  assert.deepEqual(
    asked.data.categories.map(({ text, group, own }) => [text, group, own]),
    [
      ['May 2026, Online', 'May 2026', 'Online'],
      ['May 2026, Shop', 'May 2026', 'Shop'],
      ['Jun 2026, Online', 'Jun 2026', 'Online'],
      ['Jun 2026, Shop', 'Jun 2026', 'Shop'],
    ].map((all) => all.map((one) => one.replace('May', 'Month 5').replace('Jun', 'Month 6'))),
  );
  assert.deepEqual(grid, [[0], [undefined], [2], [1]]);
  assert.deepEqual(about, [0, 1]);
  const nested = both([
    ['North', 'Harbour', 1],
    ['South', 'Quarry', 2],
  ]);
  assert.deepEqual(
    nested.asked.data.categories.map(({ text }) => text),
    ['North, Harbour', 'South, Quarry'],
  );
});

test('a histogram has the numbers between its bars, written as the money they are', () => {
  const field = { field: { name: 'Orders[Value]', ranges: { width: 0.5, to: 1.5 } } };
  const metric = { metric: { name: 'orders' } };
  const format = { kind: 'currency' as const };
  const { asked, notes } = chartOf(
    answer(
      [
        [{ below: 0 }, 1],
        [{ least: 0, below: 0.5 }, 5],
        [{ least: 1.5 }, 2],
        [null, 1],
      ],
      { columns: [field, metric] as unknown as MetricAnswer['columns'] },
    ),
    {
      ...drawn,
      columns: [{ role: 'across', label: 'Value', format }, ...roles('value')],
      money: '€',
    },
  );
  // Its settings know a bar by its numbers alone, whatever the sign of the money is.
  assert.deepEqual(
    asked.data.categories.map(({ name, text, edges, order }) => [name, text, edges, order]),
    [
      ['Below 0', 'Below €0', [null, '<€0'], undefined],
      ['0.0 to 0.5', '€0.00 to €0.50', ['€0.00', '€0.50'], undefined],
      ['1.5 and up', '€1.50 and up', ['€1.50+', null], undefined],
      ['Blank', 'Blank', undefined, undefined],
    ],
  );
  assert.deepEqual(notes, []);
});

test('periods are counted one by one, so that a chart can say where it rose the most', () => {
  const period = (from: string, to: string) => ({ from, to, name: from }) as MetricValue;
  const steps = (...periods: [string, string][]) => {
    const rows = periods.map(([from, to]) => [period(from, to), 'North', 1]);
    const { asked } = chartOf(answer(rows), {
      ...drawn,
      columns: roles('category', 'series', 'value'),
    });
    const [first = 0, ...rest] = asked.data.categories.map(({ order }) => order!);
    assert.equal(asked.data.categories[0]!.day, periods[0]![0]);
    return rest.map((order) => order - first);
  };
  const jan: [string, string] = ['2026-01-01', '2026-01-31'];
  assert.deepEqual(steps(jan, ['2026-02-01', '2026-02-28'], ['2026-04-01', '2026-04-30']), [1, 3]);
  assert.deepEqual(steps(['2025-10-01', '2025-12-31'], ['2026-01-01', '2026-03-31']), [1]);
  assert.deepEqual(steps(['2024-04-01', '2025-03-31'], ['2025-04-01', '2026-03-31']), [1]);
  assert.deepEqual(steps(['2025-12-29', '2026-01-04'], ['2026-01-05', '2026-01-11']), [1]);
  assert.deepEqual(steps(['2026-02-28', '2026-02-28'], ['2026-03-01', '2026-03-01']), [1]);
});

const settingIn = ({ asked }: ReturnType<typeof chartOf>, group: string, name: string) =>
  (asked.chart as Record<string, Record<string, unknown>>)[group]![name];

test('parts that share rows have no sum in the chart, and a note says why', () => {
  const note = {
    code: 'overlap' as const,
    metric: 'Revenue',
    message:
      'Some rows of Sales count for more than one Shops[Region], so the parts do not add up to the whole.',
  };
  const rows = [
    ['North', 'A', 5],
    ['South', 'A', 3],
  ];
  const of = (kind: string, column: number, own: Record<string, unknown>) => {
    const plain = answer(rows, { total: [null, null, 6] });
    const field = (plain.columns[column] as { field: { name: string } }).field.name;
    return chartOf(
      { ...plain, notes: [{ ...note, field }] },
      { ...drawn, kind, own, columns: roles('category', 'series', 'value') },
    );
  };
  const short = 'Parts overlap, so they do not add up to the total';
  const stacked = of('column', 1, { 'labels.totals': true });
  assert.equal(settingIn(stacked, 'labels', 'totals'), false);
  assert.equal((stacked.notes[0] as { short: string }).short, short);
  // The other field is the one whose values share rows, and each stack is a true sum.
  const other = of('column', 0, { 'labels.totals': true });
  assert.equal(settingIn(other, 'labels', 'totals'), true);
  const middle = of('doughnut', 0, { 'pie.middle': 'total' });
  assert.equal(settingIn(middle, 'pie', 'middle'), 'none');
  assert.equal(
    (middle.notes[0] as { all: string[] }).all.at(-1),
    'The percentages are of all parts together.',
  );
  assert.deepEqual(
    of('waterfall', 0, {}).notes.map((one) => (typeof one === 'string' ? one : one.short)),
    [short],
  );
});
