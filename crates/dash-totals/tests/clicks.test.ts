// Random pages with random clicks, once on all rows and once on what the file keeps. Whatever the file shows must be
// the same number. What it can't know it must say, and never guess.
//
//   cargo build --release -p dash-totals --example both --target wasm32-unknown-unknown
//   node --test crates/dash-totals/tests/clicks.test.ts      RUNS=500 FROM=1 for more
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  NOTHING,
  back,
  behind,
  chosenBy,
  chosenValues,
  clickOn,
  close,
  pageOf,
  remembering,
  show,
  tiesOf,
  type Asker,
  type Chosen,
  type Clicks,
  type Metrics,
  type Shown,
} from '../../../clicks/src/index.ts';
import {
  MetricsError,
  type MetricAnswer,
  type MetricFilter,
  type MetricGroup,
  type MetricQuestion,
  type MetricRows,
  type MetricValue,
} from '../../../vendor/canvas-design/src/metrics/index.ts';

const WASM =
  process.env.BOTH ??
  new URL('../../../target/wasm32-unknown-unknown/release/examples/both.wasm', import.meta.url);

interface Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  call(): bigint;
}
const { instance } = await WebAssembly.instantiate(readFileSync(WASM));
const { memory, alloc, call } = instance.exports as unknown as Exports;

function send<T>(request: unknown): T {
  const text = new TextEncoder().encode(JSON.stringify(request));
  const at = alloc(text.length) >>> 0;
  new Uint8Array(memory.buffer, at, text.length).set(text);
  const packed = BigInt.asUintN(64, call());
  const bytes = new Uint8Array(memory.buffer, Number(packed >> 32n), Number(packed & 0xffffffffn));
  const answer = JSON.parse(new TextDecoder().decode(bytes));
  if (answer.error) throw new MetricsError(answer.error);
  return answer.ok;
}
const asking = (page?: string): Metrics =>
  remembering(
    {
      ask: (question) => send({ page, request: { op: 'ask', question } }),
      describe: (metric) => send({ page, request: { op: 'describe', metric } }),
    },
    3000,
  );

/** The same numbers for the same seed. */
function dice(seed: number) {
  let state = seed;
  const next = (below: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    let x = Math.imul(state ^ (state >>> 12), 0x297a2d39);
    x ^= x >>> 15;
    return (x >>> 0) % below;
  };
  const one = <T>(of: T[]): T => of[next(of.length)]!;
  const some = <T>(of: T[], most: number): T[] => {
    const left = [...of];
    return Array.from({ length: 1 + next(most) }, () => left.splice(next(left.length), 1)[0]!);
  };
  return { next, one, some };
}

type Row = Record<string, unknown>;
const day = (n: number) => new Date(Date.UTC(2025, 0, 1 + n)).toISOString();

function company(seed: number) {
  const { next, one } = dice(seed);
  const rows = 40 + next(500);
  const days = 60 + next(600);
  const maybe = <T>(odds: number, value: T): T | null => (next(odds) === 0 ? null : value);
  // On some pages, not every shop has orders.
  const open = next(2) ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [3, 5, 8, 9];
  const orders: Row[] = Array.from({ length: rows }, (_, i) => {
    const product = next(6);
    return {
      Code: `O-${i}`,
      Time: maybe(60, `${day(next(days)).slice(0, 11)}${String(next(24)).padStart(2, '0')}:30:00`),
      // Shop 9 is in no list of shops.
      ShopID: maybe(30, one(open)),
      Customer: maybe(25, `C-${next(40)}`),
      Kind: ['Home', 'Home', 'Boat', 'Boat', 'Boat', 'boat'][product],
      Product: ['Vase', 'Lamp', 'Rope', 'Sail', 'Buoy', 'Oar'][product],
      Amount: maybe(20, (next(90000) + 1) / 100),
      Units: 1 + next(9),
      Returned: next(8) === 0,
      Rang: maybe(40, `${String(next(24)).padStart(2, '0')}:${String(10 + next(50))}`),
      Packed: maybe(15, `${next(90)} min`),
    };
  });
  const shops: Row[] = Array.from({ length: 8 }, (_, i) => ({
    ID: i + 1,
    // Two shops can have one name.
    Shop: `Shop ${i === 7 ? 1 : i + 1}`,
    Region: i === 6 ? null : ['North', 'South', 'West'][i % 3],
    Opened: day(-700 + i * 90).slice(0, 10),
  }));
  const customers: Row[] = Array.from({ length: 38 }, (_, i) => ({
    Name: `C-${i}`,
    Segment: one(['New', 'Regular', 'Trade']),
  }));
  const targets: Row[] = Array.from({ length: 24 }, (_, month) => month).flatMap((month) =>
    [1, 2, 3, 4].map((ShopID) => ({
      Month: new Date(Date.UTC(2025, month, 1)).toISOString().slice(0, 10),
      ShopID,
      Target: 500 + next(1000),
    })),
  );
  const stock: Row[] = Array.from({ length: 60 }, () => ({
    Day: day(next(days)).slice(0, 10),
    ShopID: 1 + next(8),
    Units: next(50),
  }));
  // Two shops share each list of who is on duty, and nobody is on Sundays.
  const duty: Row[] = [1, 2, 3, 4, 5, 6].flatMap((ShopID) =>
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((On) => ({
      ShopID,
      On,
      Lead: `Lead ${next(4)}`,
    })),
  );
  const kinds: Record<string, string> = {
    Time: 'date_time',
    Opened: 'date',
    Month: 'date',
    Day: 'date',
    ShopID: 'number',
    ID: 'number',
    Units: 'number',
    Target: 'number',
    Amount: 'number',
    Returned: 'bool',
  };
  const table = (name: string, rows: Row[]) => ({
    name,
    columns: Object.keys(rows[0]!).map((column) => ({
      name: column,
      kind: kinds[column] ?? 'text',
      values: rows.map((row) => row[column]),
    })),
  });
  return [
    table('Orders', orders),
    table('Shops', shops),
    table('Customers', customers),
    table('Targets', targets),
    table('Stock', stock),
    table('Duty', duty),
    table('Waits', [
      { Name: 'Short', Grade: 'Good' },
      { Name: 'Ages', Grade: 'Bad' },
      { Name: 'A while', Grade: 'Good' },
    ]),
  ];
}

const LINES: Record<string, string> = {
  revenue: 'SUM(Orders[Amount])',
  orders: 'COUNT(Orders)',
  filled: 'COUNT(Orders[Amount])',
  average_order: 'AVERAGE(Orders[Amount])',
  per_unit: 'revenue / SUM(Orders[Units])',
  large: 'COUNT(Orders WHERE Orders[Amount] > 500)',
  kept_revenue: 'revenue WHERE Orders[Returned] = FALSE',
  boats: 'SUM(Orders[Amount]) WHERE Orders[Kind] = "Boat" AND Orders[Units] > 3',
  northern: 'revenue WHERE Shops[Region] = "North"',
  trade: 'COUNT(Orders) WHERE Customers[Segment] = "Trade"',
  last_year: 'revenue AT LAST YEAR',
  growth: 'revenue / (revenue AT LAST YEAR) - 1',
  before: 'orders AT PREVIOUS PERIOD',
  to_date: 'revenue OVER YEAR TO DATE',
  recent: 'revenue OVER LAST 28 DAYS',
  part: 'revenue SHARE OF TOTAL',
  of_shops: 'revenue SHARE OF ALL Shops',
  of_kinds: 'orders SHARE OF ALL Orders[Kind]',
  large_part: 'large SHARE OF ALL Orders',
  largest: 'MAX(Orders[Amount])',
  smallest: 'MIN(Orders[Units])',
  latest: 'MAX(Orders[Time])',
  target: 'SUM(Targets[Target])',
  gap: 'revenue - target',
  so_far: 'target UP TO Orders',
  stock: 'LAST(Stock[Units] BY Stock[ShopID])',
  first_stock: 'FIRST(Stock[Units])',
  this_spring: 'revenue WHERE Calendar[Date] BETWEEN 2025-03-01 AND 2025-06-15',
  mornings: 'orders WHERE Orders[Time] < 2025-08-01',
  customers: 'COUNTUNIQUE(Orders[Customer])',
  middle: 'MEDIAN(Orders[Amount])',
  high: 'PERCENTILE(Orders[Amount], 0.9)',
  spread: 'STDEV(Orders[Units])',
  each_customer: 'revenue / COUNTUNIQUE(Orders[Customer])',
  dearer: 'SUM(Orders[Each])',
  dearest: 'MAX(Orders[Each])',
  waited: 'AVERAGE(Orders[Days since])',
  by_night: 'COUNT(Orders WHERE Orders[Part of day] = "Night")',
  packing: 'SUM(SECONDS(Orders[Packed]) / 60)',
  late_packed: 'COUNT(Orders WHERE HOUR(Orders[Rang]) >= 20)',
  middle_wait: 'MEDIAN(Orders[Days since])',
  middle_kept: 'MEDIAN(Orders[Amount] WHERE Orders[Returned] = FALSE)',
  planned: 'revenue * (1 + rise)',
  planned_gap: 'planned - target * (1 + rise / 2)',
  above: 'COUNT(Orders WHERE Orders[Amount] > cut)',
  above_part: 'SUM(Orders[Amount] WHERE Orders[Amount] > cut AND Orders[Units] < 6) / planned',
  each_up: 'SUM(Orders[Amount] + extra)',
  middle_up: 'middle * (1 + rise)',
};
const INPUTS = [
  'input rise = 0.05 from -0.5 to 0.5 step 0.05',
  'input cut = 500 from 0 to 900 step 50',
  'input extra = 0 from 0 to 10 step 1',
];
const SCENARIOS = ['scenario "Bold" rise 0.2, cut 300', 'scenario "Odd" extra 2, cut 850'];
/** Fields that the model works out from others, not in the order in which they need each other. */
const FIELDS = [
  'Orders[Wait] = IF(Orders[Days since] <= 200, "Short", IF(Orders[Days since] <= 500, "A while", IF(Orders[Days since] <= 9000, "Ages", "Never seen")))',
  'Orders[Days since] = DAY(Orders[Time]) - Shops[Opened]',
  'Orders[Each] = Orders[Amount] / Orders[Units]',
  'Orders[Part of day] = IF(HOUR(Orders[Rang]) < 6, "Night", IF(HOUR(Orders[Rang]) < 18, "Day", "Evening"))',
  'Orders[Weekday] = Calendar[Weekday]',
];
/** The columns that are ticked on every second page. */
const TICKED = [
  'Orders[Code]',
  'Shops[Shop]',
  'Orders[Amount]',
  'Orders[Returned]',
  'Orders[Wait]',
];
// An input inside a sum can't be moved without the rows.
const NEED_ROWS =
  /each_up|extra|customers|middle|high|spread|each_customer|COUNTUNIQUE|MEDIAN|PERCENTILE|STDEV/;

const needsRows = ({ question }: Asker) => NEED_ROWS.test(JSON.stringify(question.metrics));

const LINKS = [
  { from: ['Orders[ShopID]'], to: ['Shops[ID]'] },
  { from: ['Orders[Customer]'], to: ['Customers[Name]'] },
  { from: ['Targets[ShopID]'], to: ['Shops[ID]'] },
  { from: ['Stock[ShopID]'], to: ['Shops[ID]'] },
  { from: ['Orders[ShopID]', 'Calendar[Weekday]'], to: ['Duty[ShopID]', 'Duty[On]'] },
  { from: ['Orders[Wait]'], to: ['Waits[Name]'] },
];
const LEVELS = [
  ['Shops[Region]', 'Shops[Shop]'],
  ['Orders[Kind]', 'Orders[Product]'],
  ['Customers[Segment]', 'Customers[Name]'],
  ['Orders[Wait]', 'Orders[Part of day]'],
];
const GROUPS: MetricGroup[] = [
  'Calendar[Year]',
  'Calendar[Quarter]',
  'Calendar[Month]',
  'Calendar[Week]',
  'Calendar[Weekday]',
  'Calendar[Month of year]',
  { field: 'Orders[Time]', each: 'month' },
  { field: 'Shops[Opened]', each: 'year' },
  'Shops[Region]',
  'Shops[Shop]',
  'Shops[ID]',
  'Orders[ShopID]',
  'Orders[Kind]',
  'Orders[Product]',
  'Orders[Returned]',
  'Customers[Segment]',
  'Orders[Customer]',
  'Orders[Wait]',
  'Waits[Name]',
  'Waits[Grade]',
  'Orders[Part of day]',
  'Orders[Weekday]',
  'Duty[Lead]',
  'Inputs[Scenario]',
  'Inputs[Scenario]',
  { field: 'Orders[Amount]', ranges: 100 },
  { field: 'Orders[Amount]', ranges: 'auto' },
  { field: 'Orders[Amount]', ranges: { width: 50, from: 100, to: 600 } },
  { field: 'Orders[Units]', ranges: 2 },
  { field: 'Orders[Each]', ranges: 'auto' },
  { field: 'Orders[Days since]', ranges: { width: 90 } },
];
const FILTERS: MetricFilter[] = [
  'Orders[Amount] > 300',
  'Orders[Returned] = FALSE',
  'Shops[Region] IN ("North", "West")',
  'Calendar[Year] = 2025',
  'Orders[Code] CONTAINS "1"',
  'Orders[Kind] = "Home" OR Orders[Units] > 7',
  'Orders[Days since] > 300',
  'Orders[Part of day] = "Day"',
  { field: 'Orders[Wait]', is: ['Short', 'A while'] },
  { field: 'Inputs[Scenario]', is: ['Bold'] },
  'Inputs[Scenario] = "Odd"',
  { field: 'Shops[Shop]', is: ['Shop 1', 'Shop 2'] },
  { field: 'Orders[Product]', is: ['Rope', 'Vase', 'Oar'] },
];

const LEFT = [
  'clicks',
  'Shops[Region]',
  'Orders[ShopID]',
  'Orders[Kind]',
  'Orders[Time]',
  'Calendar[Date]',
];

interface Held {
  field: string;
  each?: 'month';
  free?: boolean;
  start?: MetricFilter;
}

const model = {
  metrics: [] as unknown[],
  fields: [] as unknown[],
  inputs: [] as unknown[],
  scenarios: [] as unknown[],
  links: LINKS,
  tables: [{ name: 'Orders', date: 'Orders[Time]' }],
};

function randomPage(seed: number) {
  const { next, one, some } = dice(seed);
  const names = Object.keys(LINES);
  const askers = Array.from({ length: 2 + next(4) }, (_, i): Asker & { still?: boolean } => {
    const metrics: MetricQuestion['metrics'] = some(names, 2);
    if (next(4) === 0) {
      const own = one(names);
      metrics.push({ name: 'own', is: next(2) ? LINES[own]! : `${own} * 2` });
    }
    const by = next(5) ? some(GROUPS, next(4) ? 1 : 2) : [];
    const question: MetricQuestion = { metrics, by };
    const fields = by.filter((group) => typeof group === 'string' && !/^Cal/.test(group));
    const first = typeof metrics[0] === 'string' ? metrics[0] : 'own';
    if (fields.length && next(3) === 0)
      question.top = { field: fields[0] as string, count: 2, by: first, rest: next(2) === 0 };
    if (next(3) === 0) question.where = some(FILTERS, 2);
    if (next(3) === 0) question.total = true;
    if (next(4) === 0) question.order = [{ by: first, down: next(2) === 0 }];
    if (next(6) === 0) question.limit = 3;
    if (next(6) === 0) question.every_period = true;
    const leaves = next(3) === 0 ? { leaves: some(LEFT, 2) } : {};
    return { id: `w${i}`, question, ignores: next(8) === 0, ...leaves, still: !by.length };
  });
  const filters: Held[] = [];
  if (next(3) === 0) filters.push({ field: 'Shops[Region]' });
  if (next(3) === 0)
    filters.push({ field: 'Orders[Kind]', start: { field: 'Orders[Kind]', is: ['Home'] } });
  if (next(4) === 0) filters.push({ field: 'Orders[Wait]' });
  if (next(4) === 0)
    filters.push({ field: 'Inputs[Scenario]', start: { field: 'Inputs[Scenario]', is: ['Bold'] } });
  if (next(3) === 0)
    filters.push({
      field: 'Calendar[Date]',
      free: true,
      ...(next(2) && { start: 'Calendar[Date] BETWEEN 2025-02-03 AND 2025-11-20' }),
    });
  return { id: 'page', askers, filters };
}

const seen = { same: 0, behind: 0, refused: 0, saved: 0, loose: 0, picks: 0, opened: 0, moved: 0 };

function near(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number')
    return Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1);
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => near((a as Row)[key], (b as Row)[key]))
    );
  }
  return a === b;
}

function compare(own: Asker, file: Shown, rows: Shown, about: () => string) {
  const isHard = needsRows(own);
  // Two scenarios at once have no numbers. The file can say something else that is wrong first, or not follow the pick.
  if (rows.problem?.code === 'unsupported') {
    assert.ok(file.problem || !near(file.loose, rows.loose), about());
    return;
  }
  if (rows.problem) {
    assert.equal(file.problem?.code, rows.problem.code, about());
    return;
  }
  if (file.problem) {
    assert.ok(isHard, `${about()} is refused: ${file.problem.message}`);
    assert.equal(file.problem.code, 'no_data', about());
    seen.refused++;
    return;
  }
  if (!near(file.loose, rows.loose)) {
    assert.ok(isHard, `${about()} does not follow`);
    seen.loose++;
    return;
  }
  const { rows: found, total, columns, notes, more } = file;
  const expected = rows;
  const pick = { rows: found, total, columns, notes, more };
  const known = {
    rows: expected.rows,
    total: expected.total,
    columns: expected.columns,
    notes: expected.notes,
    more: expected.more,
  };
  for (const key of Object.keys(pick) as (keyof typeof pick)[])
    assert.ok(
      near(pick[key], known[key]),
      `${about()}, ${key}:\n file ${JSON.stringify(pick[key])}\n rows ${JSON.stringify(known[key])}`,
    );
  seen[isHard ? 'saved' : 'same']++;
}

/** The rows behind one number, which are in the file when they were ticked. */
function compareBehind(own: Asker, file: Shown, rows: Shown, at: number, about: () => string) {
  const row = rows.rows[at];
  if (!row || rows.problem || file.problem) return;
  const ask = {
    ...behind(own.question, rows, row.mark, at % own.question.metrics.length),
    fields: TICKED,
    limit: 40,
  };
  const get = (page?: string) => {
    try {
      return send<MetricRows>({ page, request: { op: 'behind', behind: ask } });
    } catch (error) {
      return (error as MetricsError).problem;
    }
  };
  const [known, found] = [get(), get('page')];
  if ('code' in known) return;
  if ('code' in found) {
    assert.fail(`${about()}, behind: ${found.message}`);
  }
  assert.deepEqual([found.table, found.count], [known.table, known.count], `${about()}, behind`);
  assert.ok(near(found.rows, known.rows), `${about()}, the rows behind`);
  seen.behind++;
}

const FROM = Number(process.env.FROM ?? 1);
const RUNS = Number(process.env.RUNS ?? 60);
const STEPS = 14;
test(`${RUNS} random pages`, () => {
  const failed: string[] = [];
  for (let seed = FROM; seed < FROM + RUNS; seed++) {
    const { next, one } = dice(seed * 7919);
    const page = randomPage(seed);
    model.metrics = Object.entries(LINES).map(([name, is]) => ({
      name,
      is: (send({ request: { op: 'read', line: `x = ${is}` } }) as { metric: { is: unknown } })
        .metric.is,
    }));
    model.fields = FIELDS.map(
      (line) => (send({ request: { op: 'read', line } }) as { field: unknown }).field,
    );
    model.inputs = INPUTS.map(
      (line) => (send({ request: { op: 'read', line } }) as { input: unknown }).input,
    );
    model.scenarios = SCENARIOS.map(
      (line) => (send({ request: { op: 'read', line } }) as { scenario: unknown }).scenario,
    );
    // Where the reader has the inputs. As on the page, a question names only those that it goes by.
    let moved: Record<string, number> = {};
    const moving = (page?: string): Metrics => {
      const inner = asking(page);
      const ask = (question: MetricQuestion) => {
        const names = question.metrics.flatMap((metric) => {
          const line = typeof metric === 'string' ? metric : `${metric.name} = ${metric.is}`;
          try {
            return (inner.describe(line) as { inputs?: string[] }).inputs ?? [];
          } catch {
            return [];
          }
        });
        const own = Object.entries(moved).filter(([name]) => names.includes(name));
        return inner.ask(own.length ? { ...question, inputs: Object.fromEntries(own) } : question);
      };
      return { ...inner, ask } as Metrics;
    };
    const tables = company(seed);
    let step = 'opening';
    let clicks: Clicks = NOTHING;
    let held: Chosen[] = [];
    try {
      const isTicked = seed % 2 === 0;
      const ticked = isTicked ? [{ table: 'Orders', columns: TICKED }] : [];
      const report = send<{ pages: { widgets: { id: string; answers: number }[] }[] }>({
        open: { model, levels: LEVELS, tables, pages: [page], rows: ticked },
      });
      // Totals that would not give the same numbers are not used, and that would show here.
      for (const { id, answers } of report.pages[0]!.widgets) {
        const own = page.askers.find((asker) => asker.id === id)!;
        assert.ok(!answers || needsRows(own), `${id} ${JSON.stringify(own.question)} is saved`);
      }
      const dates = send<Record<string, string>>({ request: { op: 'dates' } });
      const ties = tiesOf({ levels: LEVELS, links: LINKS }, dates);
      const rows = pageOf(page.askers, ties, moving());
      const file = pageOf(page.askers, ties, moving('page'));
      const started = page.filters.flatMap(({ field, each, start }): Chosen[] => {
        if (!start) return [];
        if (typeof start === 'string') return [chosenBy(field, field, start)];
        return [chosenValues(field, { field, each }, (start as { is: MetricValue[] }).is)];
      });
      held = started;
      for (let i = 0; i < STEPS; i++) {
        step = `step ${i}`;
        Object.assign(rows, { chosen: held });
        Object.assign(file, { chosen: held });
        const [all, kept] = [show(rows, clicks), show(file, clicks)];
        for (const own of page.askers) {
          const about = () =>
            `page ${seed}, ${step}, ${own.id} ${JSON.stringify(own.question)}, held ${held.length}, clicks ${JSON.stringify(clicks.now)}`;
          const [mine, whole] = [kept.get(own.id)!, all.get(own.id)!];
          compare(own, mine, whole, about);
          if (isTicked) compareBehind(own, mine, whole, next(4), about);
        }
        if (next(4) === 0) {
          const [name, values] = one([
            ['rise', [-0.5, 0, 0.35]],
            ['cut', [0, 120, 900]],
            ['extra', [3]],
          ] as [string, number[]][]);
          moved = next(4) ? { ...moved, [name]: one(values) } : {};
          seen.moved++;
        }
        const kind = next(10);
        const last = clicks.now.at(-1);
        if (kind === 0) clicks = back(clicks);
        else if (kind === 1 && last?.open) clicks = close(clicks, last.widget, last.open.part);
        else if (kind < 4 && page.filters.length) {
          const { field, each, free } = one(page.filters);
          held = held.filter((chosen) => chosen.widget !== field);
          if (free && next(2)) {
            const from = day(next(300)).slice(0, 10);
            held.push(chosenBy(field, field, `${field} >= ${from}`));
          } else if (!free && next(3)) {
            const answer = asking().ask({ metrics: ['orders'], by: [field] }) as MetricAnswer;
            const values = answer.rows.map((row) => row[0]!);
            held.push(chosenValues(field, { field, each }, [one(values)]));
          }
        } else if (kind < 7 && last) {
          // The same bar again opens it, and opens the same in the file.
          const [before, own] = [clicks, page.askers.find((asker) => asker.id === last.widget)!];
          clicks = clickOn(rows, before, last.widget, last.marks[0]!);
          if (!needsRows(own))
            assert.deepEqual(clickOn(file, before, last.widget, last.marks[0]!), clicks);
          if (clicks !== before) seen.opened++;
        } else {
          const { id } = one(page.askers);
          const { rows: shown } = all.get(id)!;
          if (shown.length) {
            const { mark } = one(shown);
            clicks = clickOn(rows, clicks, id, mark, next(4) === 0);
            seen.picks++;
          }
        }
      }
    } catch (error) {
      failed.push(`${seed} ${step}: ${(error as Error).message.slice(0, 1800)}`);
    }
  }
  console.warn(JSON.stringify(seen));
  if (process.env.ALL) console.warn(failed.map((one) => one.slice(0, 700)).join('\n\n'));
  assert.equal(failed.length, 0, `${failed.length} pages differ. The first: ${failed[0]}`);
});
