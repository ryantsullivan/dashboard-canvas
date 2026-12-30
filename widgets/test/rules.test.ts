import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holdsAnyway, readRule, rulesOf, writeRule, type ColorRule } from '../src/rules.ts';

test('a color rule is one line, and comes back as it was', () => {
  const rules: [string, ColorRule][] = [
    ['below 0 danger', { how: 'below', limit: 0, color: 'danger' }],
    ['Margin below 0.2 danger', { column: 'Margin', how: 'below', limit: 0.2, color: 'danger' }],
    [
      'Revenue above Target success',
      { column: 'Revenue', how: 'above', limit: 'Target', color: 'success' },
    ],
    [
      '"Average order" below -5 #aa3311',
      { column: 'Average order', how: 'below', limit: -5, color: '#aa3311' },
    ],
    [
      '"below" below "2025" warning',
      { column: 'below', how: 'below', limit: '2025', color: 'warning' },
    ],
    [
      '"A \\"b\\" \\\\" above 1 accent',
      { column: 'A "b" \\', how: 'above', limit: 1, color: 'accent' },
    ],
  ];
  for (const [line, rule] of rules) {
    assert.deepEqual(readRule(line), rule);
    assert.equal(writeRule(rule), line);
  }
  assert.equal(readRule('Margin below 20% danger')!.limit, 0.2);
  assert.equal(readRule('Average order below 5 danger')!.column, 'Average order');
  assert.equal(writeRule({ how: 'below', limit: 1e-7, color: 'danger' }), 'below 0.0000001 danger');
});

test('a line that says something else is no rule', () => {
  for (const line of [
    '',
    'danger',
    'Margin 3 danger',
    'Margin below danger',
    'below 3',
    'below 3 red',
    'below "3 danger',
  ])
    assert.equal(readRule(line), undefined, line);
});

test('rules count unless something else gives the colors', () => {
  const rules = { 'shade.rules': ['below 0 danger'] };
  assert.equal(rulesOf(rules).length, 1);
  assert.equal(rulesOf({ ...rules, 'shade.by': 'rules' }).length, 1);
  assert.equal(rulesOf({ ...rules, 'shade.by': 'value' }).length, 0);
  assert.equal(rulesOf({}).length, 0);
});

test('a number is beyond its limit whatever the last days bring, or nobody can say', () => {
  // Sales to 28 June, against targets to the end of it.
  const lacks = { days: 2, of: 181 };
  assert.equal(holdsAnyway(58_644, 71_500, true, lacks), true);
  assert.equal(holdsAnyway(0.82, 0.9, true, lacks), true);
  assert.equal(holdsAnyway(101_149, 102_000, true, lacks), false);
  assert.equal(holdsAnyway(139_759, 132_800, false, lacks), true);
  // Half a year against a whole one, a difference, and days that nobody knows.
  assert.equal(holdsAnyway(365_048, 725_000, true, { days: 186, of: 365 }), false);
  assert.equal(holdsAnyway(-851, 0, true, lacks), false);
  assert.equal(holdsAnyway(1, 100, true, { days: 1, of: 1 }), false);
});
