import assert from 'node:assert/strict';
import { test } from 'node:test';
import { containsFilter, endsOf, spanFilter } from '../src/ends.ts';
import { numberQuestion } from '../src/questions.ts';

const formulas = (question: ReturnType<typeof numberQuestion>) =>
  question.metrics.map((metric) => (typeof metric === 'string' ? metric : metric.is));

test('the engine works out how a number moved, also for a formula', () => {
  assert.deepEqual(numberQuestion('revenue').metrics, ['revenue']);
  assert.deepEqual(formulas(numberQuestion('revenue', { against: 'last_year' })), [
    'revenue',
    '(revenue AT LAST YEAR)',
    'revenue - (revenue AT LAST YEAR)',
    '(revenue - (revenue AT LAST YEAR)) / ABS(revenue AT LAST YEAR)',
  ]);
  const own = { name: 'own', is: 'a - b' };
  const against = { metric: 'c + d', label: 'plan' };
  assert.equal(formulas(numberQuestion(own, { against }))[2], '(a - b) - (c + d)');
  assert.equal(
    formulas(numberQuestion(own, { against: 'last_year' }))[1],
    '((a - b) AT LAST YEAR)',
  );
});

test('a number can have its own metric for how it moved', () => {
  const growth = { name: 'growth', is: 'a / b - 1' };
  const against = { metric: 'target', label: 'plan' };
  const asked = (question = {}) =>
    formulas(numberQuestion('revenue', { moved: growth, ...question }));
  assert.deepEqual(asked(), ['revenue', 'a / b - 1']);
  assert.deepEqual([asked({ against })[1], asked({ against }).at(-1)], ['(target)', 'a / b - 1']);
});

test('a slider has round ends with everything between them', () => {
  assert.deepEqual(endsOf(3, 143), { from: 2, to: 144, step: 2 });
  assert.deepEqual(endsOf(1, 5), { from: 1, to: 5, step: 1 });
  assert.deepEqual(endsOf(0.13, 0.97), { from: 0.13, to: 0.97, step: 0.01 });
  assert.deepEqual(endsOf(7, 7), { from: 7, to: 7, step: 1 });
  const { from, to } = endsOf(-1234.5, 98765.4);
  assert.ok(from <= -1234.5 && to >= 98765.4);
});

test('filters are written so that nothing typed can end them early', () => {
  assert.equal(
    spanFilter('Sales[Price]', { from: -1, to: 2.5 }),
    'Sales[Price] BETWEEN -1 AND 2.5',
  );
  assert.equal(
    containsFilter('Shops[Shop]', ' the "old" one '),
    'Shops[Shop] CONTAINS "the ""old"" one"',
  );
  assert.equal(containsFilter('Shops[Shop]', '  '), null);
});
