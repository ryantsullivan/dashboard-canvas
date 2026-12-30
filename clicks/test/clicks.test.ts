import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MetricValue } from '@canvas/design/metrics';
import { NOTHING, back, clear, click, close, fitting, remove, type Clicks } from '../src/clicks.ts';
import { finer, levelKey, needed, textOf, valueKey, type Mark, type Part } from '../src/mark.ts';

const QUARTER = { field: 'Calendar[Quarter]' };
const span = (from: string, to: string, name: string): MetricValue => ({ from, to, name });
const quarter = (n: number): Part => ({
  level: QUARTER,
  value: span(`2026-0${n * 3 - 2}-01`, `2026-0${n * 3}-30`, `Q${n}`),
});
const month = (n: number, under?: Part): Part => ({
  level: { field: 'Calendar[Month]' },
  value: span(`2026-0${n}-01`, `2026-0${n}-28`, `M${n}`),
  ...(under && { under }),
});
const shop = (name: string): Mark => [{ level: { field: 'Shops[Shop]' }, value: name }];

const next = ([part]: Mark) => {
  const into = finer(part!.level);
  return into && { part: part!, into };
};
const on = (clicks: Clicks, widget: string, mark: Mark, add?: boolean) =>
  click(clicks, widget, mark, next, add);
/** "quarters: Q2 (in Q2 > M4), shops: Old Mill" */
const said = ({ now }: Clicks) =>
  now
    .map(({ widget, marks, open }) => {
      const names = marks
        .map((mark) => mark.map((part) => textOf(part.value)).join('+'))
        .join(' or ');
      const path: string[] = [];
      for (let one = open; one; one = one.above) path.unshift(textOf(one.part.value));
      return `${widget}: ${names}${path.length ? ` (in ${path.join(' > ')})` : ''}`;
    })
    .join(', ');

const [q1, q2, q3] = [quarter(1), quarter(2), quarter(3)];
const april = month(4, q2);

test('the first click picks, the second opens, and each step goes back alone', () => {
  let clicks = NOTHING;
  const steps = [
    ['Q2', [q2]],
    ['Q2 (in Q2)', [q2]],
    ['M4 (in Q2)', [april]],
    ['M4 (in Q2 > M4)', [april]],
  ] as const;
  for (const [is, mark] of steps) {
    clicks = on(clicks, 'time', [...mark]);
    assert.equal(said(clicks), `time: ${is}`);
  }
  for (const [is] of steps.slice(0, -1).toReversed()) {
    clicks = back(clicks);
    assert.equal(said(clicks), `time: ${is}`);
  }
  clicks = back(clicks);
  assert.equal(said(clicks), '');
  assert.equal(back(clicks), clicks);
});

test('nothing happens at the lowest level, on an error, and on a number without parts', () => {
  const clicks = on(NOTHING, 'shops', shop('Old Mill'));
  assert.equal(on(clicks, 'shops', shop('Old Mill')), clicks);
  assert.equal(on(clicks, 'shops', []), clicks);
  assert.equal(
    on(clicks, 'shops', [{ level: { field: 'Shops[Shop]' }, value: { error: 'bad_value' } }]),
    clicks,
  );
});

test('another bar takes over, and the open one stays open until the new one opens', () => {
  let clicks = on(on(NOTHING, 'time', [q2]), 'time', [q2]);
  clicks = on(clicks, 'time', [q3]);
  assert.equal(said(clicks), 'time: Q3 (in Q2)');
  clicks = on(clicks, 'time', [q3]);
  assert.equal(said(clicks), 'time: Q3 (in Q3)');
});

test('Ctrl adds and takes away, and a click on one of several picks only that', () => {
  let clicks = on(on(NOTHING, 'time', [q1]), 'time', [q2], true);
  assert.equal(said(clicks), 'time: Q1 or Q2');
  assert.equal(said(on(clicks, 'time', [q2])), 'time: Q2');
  assert.equal(said(on(clicks, 'time', [q2], true)), 'time: Q1');
  clicks = on(on(clicks, 'time', [q2], true), 'time', [q1], true);
  assert.equal(said(clicks), '');
});

test('Ctrl in an opened bar begins with what is in it', () => {
  const open = on(on(NOTHING, 'time', [q2]), 'time', [q2]);
  const one = on(open, 'time', [april], true);
  assert.equal(said(one), 'time: M4 (in Q2)');
  assert.equal(said(on(one, 'time', [month(5, q2)], true)), 'time: M4 or M5 (in Q2)');
  assert.equal(said(on(one, 'time', [april], true)), 'time: Q2 (in Q2)');
});

test('the x on a filter goes back in that widget only, and Escape goes on from there', () => {
  let clicks = on(on(NOTHING, 'time', [q2]), 'time', [q2]);
  clicks = on(on(clicks, 'shops', shop('Old Mill')), 'time', [april]);
  assert.equal(said(clicks), 'time: M4 (in Q2), shops: Old Mill');
  const month = remove(clicks, 'time', [april]);
  assert.equal(said(month), 'time: Q2 (in Q2), shops: Old Mill');
  const none = remove(month, 'time', [q2]);
  assert.equal(said(none), 'shops: Old Mill');
  assert.equal(said(back(none)), '');
  assert.equal(remove(none, 'time', [q2]), none);
});

test('the path closes a bar and all in it, and keeps it picked', () => {
  let clicks = NOTHING;
  for (const mark of [[q2], [q2], [april], [april]]) clicks = on(clicks, 'time', mark);
  assert.equal(said(close(clicks, 'time', april)), 'time: M4 (in Q2)');
  const closed = close(clicks, 'time', q2);
  assert.equal(said(closed), 'time: Q2');
  assert.equal(said(back(closed)), '');
});

test('clear all leaves nothing to go back to', () => {
  const clicks = clear(on(NOTHING, 'time', [q2]));
  assert.equal(clicks, NOTHING);
  assert.equal(clear(clicks), clicks);
});

test('what no longer fits the page goes, now and in the steps before', () => {
  let clicks = on(on(NOTHING, 'time', [q2]), 'shops', shop('Old Mill'));
  clicks = fitting(clicks, (widget) => widget === 'shops');
  assert.equal(said(clicks), 'shops: Old Mill');
  assert.equal(said(back(clicks)), '');
  assert.equal(
    fitting(clicks, () => true),
    clicks,
  );
});

test('a state is plain data', () => {
  const clicks = on(on(NOTHING, 'time', [q2]), 'time', [q2]);
  assert.equal(said(on(JSON.parse(JSON.stringify(clicks)), 'time', [april])), 'time: M4 (in Q2)');
});

test('dates go from year to day, by the calendar and by a date of a table', () => {
  const down = (field: string, each?: 'year') => {
    const all = [];
    for (let level = finer({ field, each }); level; level = finer(level))
      all.push(levelKey(level).trim());
    return all;
  };
  assert.deepEqual(down('Calendar[Year]'), [
    'calendar[quarter]',
    'calendar[month]',
    'calendar[week]',
    'calendar[date]',
  ]);
  assert.deepEqual(
    down('Sales[Date]', 'year'),
    ['quarter', 'month', 'week', 'day'].map((unit) => `sales[date] ${unit}`),
  );
  assert.deepEqual(down('Calendar[Weekday]'), []);
});

test('a week still needs its month, and a day needs neither', () => {
  const week: Part = { level: { field: 'Calendar[Week]' }, value: null, under: april };
  assert.deepEqual(needed([q2, april], week.level), [april]);
  assert.deepEqual(needed([q2, april, week], { field: 'Calendar[Date]' }), []);
});

test('each range of numbers is a value of its own', () => {
  const ranges: MetricValue[] = [{ below: 0 }, { least: 0, below: 50 }, { least: 50 }];
  assert.equal(new Set(ranges.map(valueKey)).size, 3);
  assert.deepEqual(ranges.map(textOf), ['Below 0', '0 to 50', '50 and up']);
});
