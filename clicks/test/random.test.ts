// Random clicks on a page, with every number added up again from the rows, by code that shares nothing with the
// filters and questions that it checks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MetricValue } from '@canvas/design/metrics';
import {
  NOTHING,
  back,
  chipsOf,
  clickOn,
  close,
  pageOf,
  remembering,
  remove,
  show,
  type Asker,
  type Clicks,
  type Mark,
  type Part,
} from '../src/index.ts';
import { SALES, TIES, dice, shopMetrics, type Sale } from './shop.ts';

const metrics = remembering(await shopMetrics(), 5000);
const M = ['revenue', 'orders', 'average_order'];
const WIDGETS: Asker[] = [
  { id: 'all', question: { metrics: M } },
  { id: 'years', question: { metrics: M, by: ['Calendar[Year]'], total: true } },
  { id: 'quarters', question: { metrics: M, by: ['Calendar[Quarter]'], every_period: true } },
  { id: 'months', question: { metrics: M, by: [{ field: 'Sales[Date]', each: 'month' }] } },
  { id: 'regions', question: { metrics: M, by: ['Shops[Region]'], total: true } },
  {
    id: 'top',
    question: {
      metrics: M,
      by: ['Sales[Shop]'],
      top: { field: 'Sales[Shop]', count: 5, by: 'revenue', rest: true },
      order: [{ by: 'revenue', down: true }],
      total: true,
    },
  },
  {
    id: 'both',
    question: {
      metrics: M,
      by: ['Calendar[Quarter]', 'Sales[Product]'],
      top: { field: 'Sales[Product]', count: 2, by: 'revenue', rest: true },
    },
  },
  { id: 'kinds', question: { metrics: M, by: ['Sales[Kind]', 'Shops[Region]'], limit: 5 } },
  { id: 'still', question: { metrics: M, by: ['Calendar[Weekday]'] }, ignores: true },
];
const page = pageOf(WIDGETS, TIES, metrics);

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function isOf(sale: Sale, { level, value, except, under }: Part): boolean {
  // What was in the rest of a top five can have changed since. The value says it alone.
  if (under && !under.except && !isOf(sale, under)) return false;
  const name = /\[(.*)\]/.exec(level.field)![1] as keyof Sale;
  // Through its link, a shop that is in no list of shops is a blank.
  const own = level.field === 'Shops[Shop]' && sale.Region === null ? null : sale[name];
  if (except) return !except.some((one) => one === own);
  if (value === null) return own === null;
  if (typeof value === 'object' && 'from' in value)
    return value.from <= sale.Date && sale.Date <= value.to;
  if (typeof value === 'object' && 'n' in value)
    return DAYS[(new Date(sale.Date).getUTCDay() + 6) % 7] === value.name;
  return own === value;
}
const isIn = (sale: Sale, mark: Mark) => mark.every((part) => isOf(sale, part));

function near(found: MetricValue[], sales: Sale[], about: string) {
  const sum = (of: 'Revenue' | 'Orders') => sales.reduce((all, sale) => all + sale[of], 0);
  const expected = sales.length
    ? [sum('Revenue'), sum('Orders'), sum('Revenue') / sum('Orders')]
    : [null, null, null];
  const isSame = expected.every((value, i) => {
    const own = found[i]!;
    if (value === null || typeof own !== 'number') return value === own;
    return Math.abs(own - value) < 1e-6 * Math.abs(value);
  });
  assert.ok(isSame, `${about}: ${JSON.stringify(found)}, by hand ${JSON.stringify(expected)}`);
}

let numbers = 0;
const opened = { inPlace: 0, alone: 0, deep: 0 };

function check(clicks: Clicks, about: string) {
  const all = show(page, clicks);
  for (const { id, question, ignores } of WIDGETS) {
    const { problem, rows, path, total, loose, more } = all.get(id)!;
    assert.equal(problem, undefined, `${about}, ${id}`);
    const others = clicks.now.filter((one) => one.widget !== id);
    assert.equal(loose.length, ignores ? others.length : 0, `${about}, ${id}`);
    const left = SALES.filter(
      (sale) => ignores || others.every(({ marks }) => marks.some((mark) => isIn(sale, mark))),
    );
    const width = question.by?.length ?? 0;
    for (const { values, mark, look } of rows) {
      const own = left.filter((sale) => isIn(sale, mark));
      near(values.slice(width), own, `${about}, ${id}, ${JSON.stringify(mark)}`);
      // A row is faded when nothing in it is what the other widgets follow, and picked when all of it is.
      const marks = clicks.now.find((one) => one.widget === id)?.marks;
      const counts = own.filter((sale) => marks?.some((one) => isIn(sale, one))).length;
      if (!marks) assert.equal(look, 'plain');
      else if (look === 'picked') assert.equal(counts, own.length, `${about}, ${id} is picked`);
      else if (own.length && look === 'faded')
        assert.ok(counts < own.length || mark.some((part) => part.except), `${about}, ${id} faded`);
      numbers++;
    }
    const last = path.findLast((one) => one.alone);
    // What is in the rest now, which its rows say. That each of them is right is checked above.
    const shops = last?.part.except && new Set(rows.map(({ mark }) => mark[0]!.value));
    const whole = shops
      ? left.filter((sale) => shops.has(sale.Shop))
      : left.filter((sale) => !last || isOf(sale, last.part));
    if (total) near(total, whole, `${about}, the total of ${id}`);
    // No row is missing and none is there twice.
    if (!more && !question.limit) {
      const sum = rows.reduce((sum, { values }) => sum + Number(values[width] ?? 0), 0);
      const known = whole.reduce((sum, sale) => sum + sale.Revenue, 0);
      assert.ok(Math.abs(sum - known) < 1e-3, `${about}, ${id} adds up to ${sum}, not ${known}`);
    }
    if (path.length) opened[last ? 'alone' : 'inPlace']++;
    if (path.length > 1) opened.deep++;
  }
}

const FROM = Number(process.env.FROM ?? 1);
const RUNS = Number(process.env.RUNS ?? 80);
test(`${RUNS} runs of random clicks`, () => {
  for (let seed = FROM; seed < FROM + RUNS; seed++) {
    const next = dice(seed * 7919);
    let clicks = NOTHING;
    for (let i = 0; i < 12; i++) {
      const before = clicks;
      const about = `run ${seed}, step ${i}`;
      const kind = next(12);
      const chips = chipsOf(page, clicks);
      const last = clicks.now.at(-1);
      if (kind === 0) clicks = back(clicks);
      else if (kind === 1 && chips.length) {
        const chip = chips[next(chips.length)]!;
        clicks = remove(clicks, chip.widget, chip.mark);
      } else if (kind === 2 && last?.open) clicks = close(clicks, last.widget, last.open.part);
      else if (kind < 5 && last?.open) {
        // Something in the bar that is open.
        const { rows } = show(page, clicks).get(last.widget)!;
        const inside = rows.filter(({ mark }) => mark.some((part) => part.under));
        if (inside.length)
          clicks = clickOn(page, clicks, last.widget, inside[next(inside.length)]!.mark);
      } else if (kind < 9 && last) {
        // The same bar again, which opens it when it is the only one.
        clicks = clickOn(page, clicks, last.widget, last.marks[0]!);
      } else {
        const { id } = WIDGETS[next(WIDGETS.length)]!;
        const { rows } = show(page, clicks).get(id)!;
        if (rows.length)
          clicks = clickOn(page, clicks, id, rows[next(rows.length)]!.mark, next(4) === 0);
      }
      if (clicks === before) continue;
      check(clicks, about);
    }
    for (let i = 0; clicks.past.length; i++) {
      assert.ok(i < 100);
      clicks = back(clicks);
    }
    assert.deepEqual(clicks.now, []);
  }
  console.warn(`${numbers} rows checked. Opened: ${JSON.stringify(opened)}`);
  assert.ok(opened.alone > RUNS / 10 && opened.inPlace > RUNS / 10 && opened.deep > RUNS / 10);
});
