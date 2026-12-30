import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MetricsError,
  type MetricAnswer,
  type MetricQuestion,
  type MetricValue,
} from '@canvas/design/metrics';
import {
  NOTHING,
  behind,
  chosenBy,
  chosenValues,
  chipsOf,
  clickOn,
  isWrittenAlike,
  opens,
  pageOf,
  show,
  showOne,
  tiesOf,
  type Asker,
  type Clicks,
  type Metrics,
  type Page,
  type Shown,
} from '../src/index.ts';
import { SALES, TIES, nameOf, shopMetrics } from './shop.ts';

const metrics = await shopMetrics();
const ask = (question: MetricQuestion) => metrics.ask(question).rows;
const pageWith = (questions: Record<string, MetricQuestion | Asker>, own: Metrics = metrics) =>
  pageOf(
    Object.entries(questions).map(([id, one]) => ('id' in one ? one : { id, question: one })),
    TIES,
    own,
  );
const revenue = ['revenue'];

/** Clicks on the rows with these names, one after the other, such as `quarters: Q2 2026`. */
function after(page: Page, ...steps: string[]): Clicks {
  return steps.reduce((clicks, step) => {
    const [, plus, id = '', name = ''] = /^(\+?)(\w+): (.*)$/.exec(step)!;
    const row = show(page, clicks)
      .get(id)!
      .rows.find(({ mark }) => mark.map((part) => nameOf(part.value)).join(', ') === name);
    assert.ok(row, `${step} is there`);
    return clickOn(page, clicks, id, row.mark, plus === '+');
  }, NOTHING);
}
const names = ({ rows }: Shown) =>
  rows.map(({ values, look }) => `${nameOf(values[0]!)}${look === 'picked' ? '*' : ''}`);
const only = (value: string) => [`Calendar[${value}`];

test('Q2 opens into its months in the middle of the chart, and the rest of the page shows Q2', () => {
  const page = pageWith({
    quarters: { metrics: revenue, by: ['Calendar[Quarter]'], where: only('Year] = 2025') },
    all: { metrics: revenue },
  });
  const one = after(page, 'quarters: Q2 2025');
  assert.deepEqual(names(show(page, one).get('quarters')!), [
    'Q1 2025',
    'Q2 2025*',
    'Q3 2025',
    'Q4 2025',
  ]);
  const two = after(page, 'quarters: Q2 2025', 'quarters: Q2 2025');
  const { rows, path, columns } = show(page, two).get('quarters')!;
  assert.deepEqual(names(show(page, two).get('quarters')!), [
    'Q1 2025',
    'Apr 2025*',
    'May 2025*',
    'Jun 2025*',
    'Q3 2025',
    'Q4 2025',
  ]);
  assert.deepEqual(
    path.map(({ text, alone }) => [text, alone]),
    [['Q2 2025', false]],
  );
  assert.deepEqual(columns[0], { field: { name: 'Calendar[Quarter]' } });
  for (const clicks of [one, two]) {
    assert.deepEqual(
      show(page, clicks).get('all')!.rows[0]!.values,
      ask({ metrics: revenue, where: only('Quarter] = 2025-04') })[0],
    );
    assert.deepEqual(
      chipsOf(page, clicks).map(({ text }) => text),
      ['Q2 2025'],
    );
  }
  assert.equal(rows.length, 6);
});

test('ten shops take the whole chart, and its total is that of the north', () => {
  const page = pageWith({
    regions: { metrics: revenue, by: ['Shops[Region]'], total: true },
    quarters: { metrics: revenue, by: ['Calendar[Quarter]'] },
  });
  const clicks = after(page, 'regions: North', 'regions: North');
  const shown = show(page, clicks).get('regions')!;
  assert.equal(shown.rows.length, 10);
  assert.deepEqual(shown.columns[0], { field: { name: 'Shops[Shop]' } });
  assert.deepEqual(
    shown.path.map(({ text, alone }) => [text, alone]),
    [['North', true]],
  );
  assert.deepEqual(
    [['North', ...shown.total!]],
    ask({ metrics: revenue, by: ['Shops[Region]'], where: ['Shops[Region] = "North"'] }),
  );
  // What is picked elsewhere never changes how the chart is laid out.
  const both = after(page, 'regions: North', 'regions: North', 'quarters: Q1 2025');
  assert.equal(show(page, both).get('regions')!.path[0]!.alone, true);
});

test('a share in an opened bar is of the same total as in the bars beside it', () => {
  const page = pageWith({ regions: { metrics: ['part'], by: ['Shops[Region]'] } });
  const south = after(page, 'regions: South', 'regions: South');
  const { rows } = show(page, south).get('regions')!;
  assert.equal(rows.length, 7);
  const sum = rows.reduce((all, { values }) => all + (values[1] as number), 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, `${sum}`);
});

test('last year follows the click, by month and by week', () => {
  const both = { metrics: ['revenue', 'last_year'] };
  const page = pageWith({
    months: { ...both, by: ['Calendar[Month]'] },
    regions: { ...both, by: ['Shops[Region]'] },
  });
  const month = after(page, 'months: Feb 2026');
  assert.deepEqual(
    show(page, month)
      .get('regions')!
      .rows.map(({ values }) => values),
    ask({ ...both, by: ['Shops[Region]'], where: only('Month] = 2026-02') }),
  );
  const weeks = after(page, 'months: Feb 2026', 'months: Feb 2026');
  const { rows } = show(page, weeks).get('months')!;
  const inside = rows.filter(({ look }) => look === 'picked');
  const total = ask({ ...both, where: only('Month] = 2026-02') })[0]!;
  assert.equal(inside.length, 5);
  assert.equal(
    inside.reduce((sum, { values }) => sum + (values[1] as number), 0),
    total[0],
  );
  // A week that ends in March counts only its days in February, here and on the rest of the page.
  const week = clickOn(page, weeks, 'months', inside.at(-1)!.mark);
  const shown = show(page, week).get('regions')!;
  assert.equal(
    shown.rows.reduce((sum, { values }) => sum + ((values[1] as number) ?? 0), 0),
    inside.at(-1)!.values[1],
  );
});

test('a target follows a click on the shop of a sale, and visits, which have no shop, say that they do not', () => {
  const page = pageWith({
    shops: { metrics: revenue, by: ['Sales[Shop]'] },
    months: { metrics: revenue, by: [{ field: 'Sales[Date]', each: 'month' }] },
    target: { metrics: ['target'] },
    visits: { metrics: ['visits'] },
    calm: { id: 'calm', question: { metrics: revenue }, ignores: true },
  });
  const all = show(page, after(page, 'shops: Shop 3', 'months: Jan 2026'));
  assert.deepEqual(all.get('target')!.rows[0]!.values, [1000]);
  assert.deepEqual(all.get('target')!.loose, []);
  assert.deepEqual(all.get('visits')!.rows[0]!.values, [12]);
  assert.deepEqual(all.get('visits')!.loose, [
    { widget: 'shops', why: 'no_link' },
    { widget: 'months', why: 'no_link' },
  ]);
  assert.deepEqual(all.get('calm')!.loose, [
    { widget: 'shops', why: 'ignores' },
    { widget: 'months', why: 'ignores' },
  ]);
  assert.deepEqual(all.get('calm')!.rows[0]!.values, ask({ metrics: revenue })[0]);
});

test('two bars that make no pairs: sums follow, and a number of last year says that it cannot', () => {
  const page = pageWith({
    both: { metrics: revenue, by: ['Calendar[Quarter]', 'Shops[Region]'] },
    sum: { metrics: revenue },
    earlier: { metrics: ['last_year'] },
  });
  const clicks = after(page, 'both: Q1 2026, North', '+both: Q2 2026, South');
  const all = show(page, clicks);
  const [north, south] = ['North', 'South'].map((name, i) =>
    SALES.filter(
      (sale) =>
        sale.Region === name &&
        sale.Date.slice(0, 4) === '2026' &&
        Math.ceil(Number(sale.Date.slice(5, 7)) / 3) === i + 1,
    ).reduce((sum, sale) => sum + sale.Revenue, 0),
  );
  assert.deepEqual(all.get('sum')!.rows[0]!.values, [north! + south!]);
  assert.deepEqual(all.get('earlier')!.loose, [{ widget: 'both', why: 'mixed' }]);
  assert.equal(all.get('earlier')!.problem, undefined);
  assert.deepEqual(
    all
      .get('both')!
      .rows.filter(({ look }) => look === 'picked')
      .map(({ mark }) => mark.map((part) => nameOf(part.value)).join()),
    ['Q1 2026,North', 'Q2 2026,South'],
  );
  assert.deepEqual(
    chipsOf(page, clicks).map(({ text }) => text),
    ['Q1 2026, North', 'Q2 2026, South'],
  );
});

test('a widget that cannot be calculated says why, and the others go on', () => {
  const page = pageWith({
    wrong: { metrics: ['nothing'], by: ['Shops[Region]'] },
    fine: { metrics: revenue },
  });
  const all = show(page, NOTHING);
  assert.equal(all.get('wrong')!.problem?.code, 'unknown_name');
  assert.deepEqual(all.get('wrong')!.rows, []);
  assert.equal(all.get('fine')!.rows.length, 1);
});

test('when the finer level is too long to look through, the bar is asked for by itself', () => {
  // As the engine does with more than 50,000 rows.
  const short: Metrics = {
    describe: metrics.describe,
    ask: (question): MetricAnswer => {
      const answer = metrics.ask(question);
      return {
        ...answer,
        rows: answer.rows.slice(0, 14),
        more: Math.max(0, answer.rows.length - 14),
      };
    },
  };
  const page = pageWith({ regions: { metrics: revenue, by: ['Shops[Region]'] } }, short);
  const shown = show(page, after(page, 'regions: South', 'regions: South')).get('regions')!;
  assert.deepEqual(names(shown), ['Shop 11*', 'Shop 12*', 'Shop 13*', 'Shop 14*']);
  assert.equal(shown.path[0]!.alone, true);
});

test('the order of a chart goes on in an opened bar', () => {
  const by = (order: MetricQuestion['order'], group: MetricQuestion['by']) =>
    pageWith({ one: { metrics: revenue, by: group, order } });
  const months = by([{ by: 'Sales[Date]', down: true }], [{ field: 'Sales[Date]', each: 'month' }]);
  const { rows } = show(months, after(months, 'one: Mar 2025', 'one: Mar 2025')).get('one')!;
  const days = rows.map(({ values: [value] }) => (value as { from: string }).from);
  assert.ok(days.length > 20);
  assert.deepEqual(days, days.toSorted().toReversed());
  const two = by(
    [{ by: 'Sales[Date]', down: true }],
    ['Sales[Kind]', { field: 'Sales[Date]', each: 'month' }],
  );
  const row = show(two, NOTHING)
    .get('one')!
    .rows.find(({ mark }) => nameOf(mark[1]!.value) === 'Jun 2025')!;
  const time = [{ ...row.mark[1]! }];
  const open = clickOn(two, clickOn(two, NOTHING, 'one', time), 'one', time);
  const kinds = show(two, open)
    .get('one')!
    .rows.filter(({ look }) => look === 'picked')
    .map(({ values: [kind, week] }) => `${String(kind)} ${(week as { from: string }).from}`);
  for (const kind of ['Boat', 'Home']) {
    const own = kinds.filter((one) => one.startsWith(kind));
    assert.ok(own.length > 1);
    assert.deepEqual(own, own.toSorted().toReversed());
  }
  const south = by([{ by: 'revenue', down: true }], ['Shops[Region]']);
  const shown = show(south, after(south, 'one: South', 'one: South')).get('one')!;
  const sums = shown.rows.filter(({ look }) => look === 'picked').map(({ values }) => values[1]);
  assert.deepEqual(
    sums,
    sums.toSorted((a, b) => Number(b) - Number(a)),
  );
});

test('the rows behind a bar add up to it', () => {
  const question: MetricQuestion = { metrics: ['orders'], by: ['Shops[Region]'] };
  const page = pageWith({ regions: question, months: { ...question, by: ['Calendar[Month]'] } });
  const clicks = after(page, 'months: May 2025', 'regions: South', 'regions: South');
  const shown = show(page, clicks).get('regions')!;
  for (const { mark, values } of shown.rows) {
    const { rows, fields } = metrics.behind({ ...behind(question, shown, mark), limit: 5000 });
    const at = fields.findIndex((field) => field === 'Sales[Orders]' || field === 'Orders');
    const sum = rows.reduce((all, row) => all + (row[at] as number), 0);
    assert.equal(sum, values[1]);
  }
});

test('levels that a chart shows already are left out, and the first list with more counts', () => {
  const page = pageWith({
    table: { metrics: revenue, by: ['Shops[Region]', 'Shops[Shop]'] },
    kinds: { metrics: revenue, by: ['Calendar[Weekday]', 'Sales[Kind]'] },
    time: { metrics: revenue, by: ['Calendar[Quarter]', 'Calendar[Month]'] },
    target: { metrics: ['target'], by: ['Sales[Kind]'] },
  });
  const into = (id: string, ...values: [string, MetricValue][]) =>
    opens(
      page,
      page.widgets.find((one) => one.id === id)!,
      values.map(([field, value]) => ({ level: { field }, value })),
    )?.into;
  assert.equal(into('table', ['Shops[Region]', 'North'], ['Shops[Shop]', 'Shop 1']), undefined);
  assert.deepEqual(
    into('kinds', ['Calendar[Weekday]', { n: 1, name: 'Monday' }], ['Sales[Kind]', 'Boat']),
    {
      field: 'Sales[Product]',
    },
  );
  assert.deepEqual(
    into('time', ['Calendar[Quarter]', { from: '2025-01-01', to: '2025-03-31', name: '' }]),
    {
      field: 'Calendar[Week]',
    },
  );
  assert.equal(into('target', ['Sales[Kind]', 'Boat']), undefined);
});

test('the ties come from the model file as it is', () => {
  const ties = tiesOf(
    {
      levels: [['Shops[Region]', 'Shops[Shop]']],
      links: [
        { from: ['Sales[Shop]'], to: ['Shops[Shop]'] },
        { from: ['Sales[Shop]', 'Sales[Date]'], to: ['Plans[Shop]', 'Plans[Day]'] },
      ],
    },
    // Lines go by a date of the orders, which themselves go by another one.
    { Sales: 'Sales[Date]', Lines: 'Orders[Paid]', 'Our orders': "'our orders'[Day]" },
  );
  assert.deepEqual(ties, {
    levels: [['Shops[Region]', 'Shops[Shop]']],
    links: [['Sales[Shop]', 'Shops[Shop]']],
    dates: ['Sales[Date]', "'our orders'[Day]"],
  });
});

test('a weekday is followed over a link by its rows, and not by its name where that is written otherwise', async () => {
  const own = await shopMetrics();
  const column = (name: string, values: (string | number | null)[]) => ({
    ...{ name, values },
    kind: typeof values[0] === 'number' ? ('number' as const) : ('text' as const),
  });
  const model = (menu: string, visits = 'Calendar[Weekday]') => {
    own.model(
      [
        'table Visits from visits date:Date',
        `Visits[Weekday] = ${visits}`,
        'link Visits[Weekday] -> Menu[Day]',
        'visits = SUM(Visits[Count])',
        'dishes = COUNT(Menu)',
      ].join('\n'),
    );
    own.table({
      name: 'Visits',
      columns: [
        // A Monday, a Tuesday and the Monday after.
        { name: 'Date', kind: 'date', values: ['2026-06-01', '2026-06-02', '2026-06-08'] },
        column('Count', [3, 5, 4]),
      ],
    });
    own.table({
      name: 'Menu',
      columns: [column('Day', menu.split(' ')), column('Dish', ['Soup', 'Pie'])],
    });
    const links = [{ from: ['Visits[Weekday]'], to: ['Menu[Day]'] }];
    return tiesOf({ levels: [], links }, own.dates(), (from, to) => isWrittenAlike(own, from, to));
  };
  const all = [['Visits[Weekday]', 'Menu[Day]']];
  assert.deepEqual(model('Monday Tuesday').links, all);
  assert.deepEqual(model('Lunch Dinner').links, all);
  const ties = model('Mon Tue');
  assert.deepEqual(own.wrongFields(), []);
  assert.deepEqual(ties.links, []);
  assert.deepEqual(
    tiesOf({ levels: [], links: [{ from: ['Calendar[Weekday]'], to: ['Menu[Day]'] }] }, {}).links,
    [],
  );

  // Both ways, the numbers are those of the rows, and what has no way there keeps its own and says so.
  const by = (field: string): MetricQuestion => ({ metrics: ['visits'], by: [field] });
  const widgets: Asker[] = [
    { id: 'days', question: by('Visits[Weekday]') },
    { id: 'dishes', question: by('Menu[Dish]') },
    { id: 'served', question: { metrics: ['dishes'] } },
  ];
  const page = pageOf(widgets, ties, own);
  const shown = show(page, after(page, 'days: Monday'));
  const rows = (id: string) => shown.get(id)!.rows.map(({ values }) => values);
  assert.deepEqual(rows('dishes'), [['Soup', 7]]);
  assert.deepEqual(rows('served'), [[2]]);
  assert.equal(shown.get('served')!.loose.length, 1);
});

test('a module that has stopped is not taken for a wrong question', () => {
  const stop = () => {
    throw new MetricsError({ code: 'unsupported', message: 'Stopped.' }, true);
  };
  const page = pageWith({ one: { metrics: revenue } }, { describe: metrics.describe, ask: stop });
  assert.throws(() => show(page, NOTHING), MetricsError);
});

test('what a filter of the page holds is followed by every widget that can', () => {
  const page = {
    ...pageWith({
      shops: { metrics: revenue, by: ['Shops[Shop]'] },
      visits: { metrics: ['visits'] },
    }),
    chosen: [chosenValues('region', { field: 'Shops[Region]' }, ['North'])],
  };
  const all = show(page, NOTHING);
  const [north] = ask({ metrics: revenue, where: ['Shops[Region] = "North"'] });
  const sum = all.get('shops')!.rows.reduce((so, { values }) => so + Number(values[1]), 0);
  assert.equal(Math.round(sum), Math.round(Number(north![0])));
  // It is no click, so nothing in the widget stands back.
  assert.ok(all.get('shops')!.rows.every(({ look }) => look === 'plain'));
  assert.deepEqual(all.get('visits')!.loose, [{ widget: 'region', why: 'no_link' }]);
});

test('a condition from a filter counts too, and one widget can be asked alone', () => {
  const where = 'Calendar[Date] BETWEEN 2025-04-01 AND 2025-06-30';
  const page = {
    ...pageWith({ all: { metrics: revenue } }),
    chosen: [chosenBy('dates', 'Calendar[Date]', where)],
  };
  const [spring] = ask({ metrics: revenue, where: [where] });
  assert.deepEqual(show(page, NOTHING).get('all')!.rows[0]!.values, spring);
  // It does not have to be one of the page.
  const other = showOne(page, { id: 'new', question: { metrics: revenue } }, NOTHING);
  assert.deepEqual(other.rows[0]!.values, spring);
});

test('a widget can leave out one filter, a field wherever it is picked, or all clicks', () => {
  const by = ['Shops[Shop]'];
  const spring = 'Calendar[Date] BETWEEN 2025-04-01 AND 2025-06-30';
  const north = 'Shops[Region] = "North"';
  const page = {
    ...pageWith({
      shops: { metrics: revenue, by },
      sold: { metrics: revenue, by: ['Sales[Shop]'] },
      region: { id: 'region', question: { metrics: revenue }, leaves: ['Shops[Region]'] },
      shop: { id: 'shop', question: { metrics: revenue }, leaves: ['Shops[Shop]'] },
      calm: { id: 'calm', question: { metrics: revenue }, leaves: ['clicks'] },
    }),
    chosen: [
      chosenValues('regions', { field: 'Shops[Region]' }, ['North']),
      chosenBy('dates', 'Calendar[Date]', spring),
    ],
  };
  const value = (where: string[]) => ask({ metrics: revenue, where })[0];
  // A shop that is picked in the sales is the same shop.
  for (const id of ['shops', 'sold']) {
    const all = show(page, after(page, `${id}: Shop 3`));
    const is = (one: string) => all.get(one)!.rows[0]!.values;
    const shop = 'Sales[Shop] = "Shop 3"';
    assert.deepEqual(is('region'), value([spring, shop]));
    assert.deepEqual(is('shop'), value([spring, north]));
    assert.deepEqual(is('calm'), value([spring, north]));
    assert.deepEqual(all.get('region')!.loose, [{ widget: 'regions', why: 'ignores' }]);
    assert.deepEqual(all.get('shop')!.loose, [{ widget: id, why: 'ignores' }]);
    assert.deepEqual(all.get('calm')!.loose, [{ widget: id, why: 'ignores' }]);
  }
});
