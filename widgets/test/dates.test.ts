import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addMonths,
  datesOf,
  datesQuestion,
  pickText,
  readDay,
  weeksOf,
  type DatePick,
} from '../src/dates.ts';
import type { MetricAnswer, MetricValue } from '@canvas/design/metrics';

const DAY = '2026-06-17';
const answer = (...periods: MetricValue[]): MetricAnswer => ({
  columns: [],
  rows: periods.map((period) => [period, 1]),
  more: 0,
  notes: [],
});
const [apr, may, jun] = [
  { from: '2026-04-01', to: '2026-04-30', name: 'Apr 2026' },
  { from: '2026-05-01', to: '2026-05-31', name: 'May 2026' },
  { from: '2026-06-01', to: '2026-06-30', name: 'Jun 2026' },
];

test('the last days end with the data', () => {
  const pick: DatePick = { last: 7 };
  assert.equal(datesQuestion(pick, DAY, 'revenue'), null);
  assert.deepEqual(datesOf(pick, DAY), {
    from: '2026-06-11',
    to: DAY,
    where: 'Calendar[Date] BETWEEN 2026-06-11 AND 2026-06-17',
  });
});

test('a period comes from the calendar of the model', () => {
  const now = datesOf({ this: 'month' }, DAY, answer(jun, may));
  assert.deepEqual(now?.where, { field: 'Calendar[Month]', is: [jun] });
  assert.equal(datesOf({ before: 'month' }, DAY, answer(jun, may))?.from, may.from);
});

test('a month without data is not passed over in silence', () => {
  assert.equal(datesOf({ before: 'month' }, DAY, answer(jun, apr)), null);
  assert.equal(datesOf({ before: 'month' }, DAY, answer(jun)), null);
  assert.equal(datesOf({ this: 'month' }, DAY, answer(may)), null);
  assert.equal(datesOf({ this: 'month' }, DAY, answer()), null);
});

test('picks in words', () => {
  assert.equal(pickText(null), 'All dates');
  assert.equal(pickText({ last: 28 }), 'Last 28 days');
  assert.equal(pickText({ before: 'quarter' }), 'Last quarter');
  assert.equal(pickText({ from: '2026-06-01', to: DAY }), '1 – 17 Jun 2026');
});

test('days as people type them, and none that could be two', () => {
  for (const text of ['2026-6-17', '17 June 2026', 'Jun 17, 2026', ' 17 jun 2026 '])
    assert.equal(readDay(text), DAY, text);
  for (const text of ['', '6/7/2026', '31 Jun 2026', '2026-13-01', '17 foo 2026', '0 Jun 2026'])
    assert.equal(readDay(text), null, text);
});

test('months and weeks', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-01-31', -2), '2025-11-30');
  assert.equal(addMonths('2024-02-29', 12), '2025-02-28');
  const june = weeksOf(DAY, 1);
  assert.equal(june[0]![0], '2026-06-01');
  assert.equal(june.at(-1)![6], '2026-07-05');
  // A month that starts on the first day of a week has no empty week before it.
  assert.equal(weeksOf('2026-02-10', 0).length, 4);
});
