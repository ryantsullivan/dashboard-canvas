import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MetricFormat } from '@canvas/design/metrics';
import { nextOrder, pickedText, toggled } from '../src/picks.ts';
import { cellsOf, numbersOf, settingsOf } from '../src/settings.ts';
import {
  columnName,
  daysText,
  fieldName,
  keyOf,
  numberText,
  placesFor,
  placesForAll,
  saysOf,
  shortText,
  valueText,
} from '../src/text.ts';

const money: MetricFormat = { kind: 'currency' };
const share: MetricFormat = { kind: 'percent' };

test('a number is written as its metric says', () => {
  assert.equal(numberText(1082292, money), '$1,082,292');
  assert.equal(numberText(-12.5, { kind: 'currency', places: 2 }), '-$12.50');
  assert.equal(numberText(0.354, share), '35.4%');
  assert.equal(numberText(12, money, { money: '€' }), '€12');
  assert.equal(numberText(100 / 3), '33.33');
  assert.equal(numberText(-0.2, money), '$0');
});

test('a big number is short from a million on, and never changes its size by rounding', () => {
  assert.equal(shortText(1082292, money), '$1.08M');
  assert.equal(shortText(999_499.6, money), '$999,500');
  assert.equal(shortText(999_999.6, money), '$1.00M');
  assert.equal(shortText(999_999_999, money), '$1.00B');
  assert.equal(shortText(-2_500_000), '-2.50M');
  assert.equal(shortText(27.804, { kind: 'currency', places: 2 }), '$27.80');
  assert.equal(shortText(8984, undefined, { unit: 'thousands' }), '9.0K');
  assert.equal(shortText(8984, undefined, { unit: 'thousands', decimals: 2 }), '8.98K');
  // A share has no thousands.
  assert.equal(shortText(12.5, share, { unit: 'thousands' }), '1,250.0%');
});

test('the numbers of one column have the same decimals', () => {
  assert.equal(placesFor([1, 2, 3]), 0);
  assert.equal(placesFor([1, 2.5]), 2);
  assert.equal(placesFor([0.01, 0.5]), 3);
  assert.equal(placesFor([0.5], share), 1);
  // Together, large ones have none, unless a small one beside them would lose too much.
  assert.equal(placesForAll([1270.75, 159.34]), 0);
  assert.equal(placesForAll([1270.75, 1.5]), 2);
  assert.equal(placesForAll([12.5, 1500.25], undefined, [12.5]), 2);
  assert.equal(placesForAll([1270.75], { kind: 'currency', places: 2 }), 2);
});

test('values and names in words', () => {
  assert.equal(valueText('2026-06-17'), '17 Jun 2026');
  assert.equal(valueText({ rest: 1 }), '1 other');
  assert.equal(valueText({ error: 'divided_by_zero' }), 'Error');
  assert.equal(valueText(true), 'Yes');
  assert.equal(fieldName("'Our shops'[Region]"), 'Region');
  assert.equal(columnName({ metric: { name: 'average_order' } }), 'Average order');
  assert.equal(daysText('2026-06-03', '2026-06-17'), '3 – 17 Jun 2026');
  assert.equal(daysText('2026-05-03', '2026-06-17'), '3 May – 17 Jun 2026');
  assert.equal(daysText('2025-12-31', '2026-01-01'), '31 Dec 2025 – 1 Jan 2026');
  assert.equal(daysText('2026-06-17', '2026-06-17'), '17 Jun 2026');
});

test('a period is the same one, whatever it is called', () => {
  const june = { from: '2026-06-01', to: '2026-06-30' };
  assert.equal(keyOf({ ...june, name: 'June' }), keyOf({ ...june, name: 'Jun 2026' }));
  assert.notEqual(keyOf('1'), keyOf(1));
  assert.notEqual(keyOf(null), keyOf(''));
});

test('picking and letting go', () => {
  assert.deepEqual(toggled(['North'], 'East'), ['North', 'East']);
  assert.deepEqual(toggled(['North', 'East'], 'North'), ['East']);
  assert.equal(pickedText([]), 'All');
  assert.equal(pickedText(['North', null]), 'North, Blank');
  assert.equal(pickedText(['a', 'b', 'c']), '3 picked');
});

test('a header asks for the useful order first, then the other, then the usual one', () => {
  const by = 'revenue';
  assert.deepEqual(nextOrder(by, true), { by, down: true });
  assert.deepEqual(nextOrder(by, true, { by, down: true }), { by, down: false });
  assert.equal(nextOrder(by, true, { by, down: false }), null);
  assert.deepEqual(nextOrder('Shops[Shop]', false, { by }), { by: 'Shops[Shop]', down: false });
  assert.deepEqual(nextOrder(by, false, { by }), { by, down: true });
});

test('settings are read by their shared names, and what is not understood is left alone', () => {
  const settings = settingsOf({ title: 'x', 'chart.cells.Revenue': 'bar', 'chart.sort': 'down' });
  assert.deepEqual(settings, { 'cells.Revenue': 'bar', sort: 'down' });
  assert.deepEqual(cellsOf(settings, ['Revenue', 'revenue']), { as: 'bar' });
  assert.deepEqual(cellsOf({ 'cells.x': 'trend' }, ['x']), { as: 'number', not: 'trend' });
  assert.deepEqual(numbersOf({ 'numbers.decimals': 99, 'numbers.unit': 'dozens' }), {});
});

test('a range of numbers is written with its ends, or the one that it has', () => {
  assert.equal(valueText({ least: 1000, below: 1500 }), '1,000 to 1,500');
  assert.equal(valueText({ least: 500 }, money), '$500 and up');
  assert.equal(valueText({ below: 0 }), 'Below 0');
});

test('rows that count more than once are said in a few words, with the reason behind them', () => {
  const say = (end: string) =>
    saysOf([
      {
        code: 'overlap',
        metric: 'Revenue',
        field: 'Tags[Tag]',
        message: `Some rows of Sales count for more than one Tags[Tag], ${end}`,
      },
    ]);
  assert.deepEqual(say('so the parts do not add up to the whole.'), [
    {
      short: 'Parts overlap, so they do not add up to the total',
      all: [
        'Some rows of Sales have more than one Tag. They count under each, and once in the total.',
      ],
    },
  ]);
  assert.deepEqual(say('so this counts those rows more than once.'), [
    {
      short: 'Some rows count more than once',
      all: ['Some rows of Sales have more than one Tag, and this number counts them for each.'],
    },
  ]);
});
