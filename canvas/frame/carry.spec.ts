import { expect, test } from '@playwright/test';
import { carry } from '../src/carry';
import { isStale } from '../src/review';

const AGREED = {
  dashboard: { title: 'Shops' },
  widgets: { a: { title: 'Sales', place: { x: 0, y: 0 } }, b: { title: 'Costs' } },
};
const but = (widgets: object, title = 'Shops') => ({
  dashboard: { title },
  widgets: { ...AGREED.widgets, ...widgets },
});

test('work goes in beside what others changed in the same widget', () => {
  const mine = but({ a: { title: 'Sales by month', place: { x: 0, y: 0 } } });
  const theirs = but({ a: { title: 'Sales', place: { y: 0, x: 8 } } }, 'Harbour shops');
  expect(carry(AGREED, mine, theirs, 'dashboard')).toEqual({
    edits: [{ root: 'widgets', key: 'a', field: 'title', value: 'Sales by month' }],
    lost: false,
  });
});

test('what both changed stays as theirs, and is told', () => {
  const now = carry(AGREED, but({}, 'Mine'), but({}, 'Theirs'), 'dashboard');
  expect(now).toEqual({ edits: [], lost: true });
  expect(carry(AGREED, but({}, 'Both'), but({}, 'Both'), 'dashboard').lost).toBe(false);
});

test('new and deleted entries go over, unless somebody worked on them', () => {
  const { a } = AGREED.widgets;
  const mine = { ...AGREED, widgets: { a, c: { title: 'New' } } };
  expect(carry(AGREED, mine, AGREED, 'dashboard').edits).toEqual([
    { root: 'widgets', key: 'b' },
    { root: 'widgets', key: 'c', value: { title: 'New' } },
  ]);
  const { edits, lost } = carry(AGREED, mine, but({ b: { title: 'Costs now' } }), 'dashboard');
  expect(edits.map((edit) => edit.key)).toEqual(['c']);
  expect(lost).toBe(true);
});

test('a suggestion is out of date once its place has something else than it knew', () => {
  const now = { title: 'Mine', 'chart.marks.best': 'line 4' };
  const field = { part: 'widgets/a', field: 'title', after: 'New' };
  expect(isStale({ ...field, before: 'Mine' }, now)).toBe(false);
  expect(isStale({ ...field, before: 'Old' }, now)).toBe(true);
  expect(isStale({ ...field, before: 'Old', after: 'Mine' }, now)).toBe(false);
  expect(isStale({ ...field, before: 'Mine' }, undefined)).toBe(true);
  // A whole widget, which is new or goes. How deep its values are written does not matter.
  const whole = { title: 'Mine', chart: { marks: { best: 'line 4' } } };
  expect(isStale({ part: 'widgets/a', after: whole }, undefined)).toBe(false);
  expect(isStale({ part: 'widgets/a', before: whole }, now)).toBe(false);
  expect(isStale({ part: 'widgets/a', before: { title: 'Old' } }, now)).toBe(true);
});
