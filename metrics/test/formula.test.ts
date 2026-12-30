import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  comparing,
  conditionOf,
  formulaOf,
  joinField,
  metricNames,
  num,
  partsOf,
  same,
  splitField,
  stepsOf,
  togetherOf,
  type Expr,
} from '../src/formula.ts';
import { firstOf, freeName, newMetric, withFormula, type Known } from '../src/naming.ts';

const revenue: Expr = { name: 'revenue' };
const known: Known = {
  tables: [
    {
      name: 'Sales',
      columns: [
        { name: 'Revenue', kind: 'decimal' },
        { name: 'Shop', kind: 'text' },
        { name: 'Returned', kind: 'bool' },
      ],
    },
  ],
  metrics: [
    {
      name: 'revenue',
      is: { aggregate: { what: 'sum', of: { field: 'Sales[Revenue]' } } },
      label: 'Revenue',
      format: { kind: 'currency' },
    },
  ],
};

test('a growth is one step, in both ways to write it', () => {
  const was: Expr = { at: [revenue, { ago: { n: 1, unit: 'year' } }] };
  const short: Expr = { two: ['-', { two: ['/', revenue, was] }, num(1)] };
  const long: Expr = { two: ['/', { two: ['-', revenue, was] }, was] };
  for (const x of [short, long]) {
    const { base, steps } = stepsOf(x);
    assert.deepEqual(base, revenue);
    assert.deepEqual(
      steps.map((step) => step.do),
      ['growth'],
    );
    assert.deepEqual(formulaOf({ base, steps }), x);
  }
  // Another number, or the earlier time of something else, is no growth.
  const other: Expr = { two: ['/', { two: ['-', revenue, was] }, revenue] };
  assert.equal(stepsOf(other).steps.length, 2);
});

test('what is worked out for each customer has a name and the look of its metric', () => {
  const by = ['Sales[Shop]'];
  const per = (what: 'average' | 'max' | 'count'): Expr => ({
    aggregate: { what, of: revenue, by },
  });
  assert.equal(newMetric(per('average'), known).label, 'Average revenue per shop');
  assert.deepEqual(newMetric(per('average'), known).format, { kind: 'currency' });
  assert.equal(newMetric(per('max'), known).label, 'Highest revenue per shop');
  assert.equal(newMetric(per('count'), known).format, undefined);
  assert.deepEqual(metricNames(per('average')), ['revenue']);
  const rows: Expr = { aggregate: { what: 'count', of: { name: 'Sales' } } };
  assert.deepEqual(metricNames(rows), []);
});

test('groups of conditions keep their brackets', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((text): Expr => ({
    two: ['=', { field: 'Sales[Shop]' }, { text }],
  })) as [Expr, Expr, Expr];
  const x: Expr = { two: ['and', { two: ['and', a, b] }, { two: ['or', b, c] }] };
  const group = togetherOf(x)!;
  assert.equal(group.items.length, 3);
  assert.deepEqual(conditionOf(group), x);
  assert.equal(togetherOf(group.items[2]!)!.join, 'any');
  const none: Expr = { not: { two: ['or', a, b] } };
  assert.equal(togetherOf(none)!.join, 'none');
  assert.deepEqual(conditionOf(togetherOf(none)!), none);
  assert.equal(conditionOf({ join: 'any', items: [] }), null);
});

test('one value is a comparison and several are a list', () => {
  const left: Expr = { field: 'Sales[Shop]' };
  const one = comparing({ left, how: 'is', not: true, right: [{ text: 'A' }] });
  assert.deepEqual(one, { two: ['<>', left, { text: 'A' }] });
  const two = comparing({ ...partsOf(one), right: [{ text: 'A' }, { text: 'B' }] });
  assert.deepEqual(two, { not: { in: [left, [{ text: 'A' }, { text: 'B' }]] } });
  assert.equal(partsOf(two).not, true);
});

test('names of fields are taken apart and put together', () => {
  for (const [table, field] of [
    ['Sales', 'Net [EUR]'],
    ["Dana's shops", 'Region'],
  ] as const)
    assert.deepEqual(splitField(joinField(table, field)), { table, field });
  assert.equal(joinField('Our shops', 'a'), "'Our shops'[a]");
});

test('a new metric has a name, a label and a look by itself', () => {
  const average: Expr = { aggregate: { what: 'average', of: { field: 'Sales[Revenue]' } } };
  assert.deepEqual(newMetric(average, known), {
    name: 'average_revenue',
    is: average,
    label: 'Average revenue',
    format: { kind: 'currency' },
  });
  assert.equal(
    newMetric(firstOf({ field: 'Sales[Revenue]' }, known.tables), known).name,
    'revenue_2',
  );
  assert.equal(
    newMetric(firstOf({ field: 'Sales[Returned]' }, known.tables), known).name,
    'sales_returned',
  );
  assert.equal(freeName('Total', known), 'total_2');
});

test('the label and the look follow the menus until somebody chooses them', () => {
  const made = newMetric(revenue, known);
  assert.equal(made.label, 'Revenue 2');
  const growth = formulaOf({
    base: revenue,
    steps: [{ do: 'growth', when: { ago: { n: 1, unit: 'year' } }, less: 0 }],
  });
  const grown = withFormula(made, growth, { ...known, metrics: [...known.metrics, made] });
  assert.equal(grown.label, 'Growth of revenue');
  assert.deepEqual(grown.format, { kind: 'percent' });
  assert.equal(grown.name, made.name);
  const named = withFormula({ ...made, label: 'Mine', format: { kind: 'number' } }, growth, known);
  assert.deepEqual([named.label, named.format], ['Mine', { kind: 'number' }]);
});

/** Any formula that the language can write. */
function anyExpr(chance: () => number, depth: number): Expr {
  const pick = <T>(all: readonly T[]): T => all[Math.floor(chance() * all.length)]!;
  const x = () => anyExpr(chance, depth - 1);
  if (depth <= 0) return pick<Expr>([revenue, num(1), num(2), { name: 'target' }]);
  const when = pick(['previous', { ago: { n: 1, unit: 'year' } }] as const);
  return pick<() => Expr>([
    () => ({ two: [pick(['+', '-', '*', '/'] as const), x(), x()] }),
    () => ({ at: [x(), when] }),
    () => {
      const a = x();
      return { two: ['-', { two: ['/', a, { at: [a, when] }] }, num(1)] };
    },
    () => {
      const a = x();
      return { two: ['/', { two: ['-', a, { at: [a, when] }] }, { at: [a, when] }] };
    },
    () => ({ over: [x(), 'all_to_date'] }),
    () => ({ up_to: [x(), 'Sales'] }),
    () => ({ of: [x(), 'total'] }),
    () => ({ share_of: [x(), { all: [{ table: 'Shops' }] }] }),
    () => ({ where: [x(), { two: ['=', { field: 'Sales[Shop]' }, { text: 'A' }] }] }),
    () => ({ minus: x() }),
    () => ({ call: [pick(['round', 'abs'] as const), [x()]] }),
    () => ({ call: ['round', [x(), num(2)]] }),
    () => ({ call: ['ifblank', [x(), x()]] }),
    () => ({ call: ['if', [{ two: ['>', x(), num(0)] }, x(), x()]] }),
  ])();
}

test('a thousand formulas come back out of their steps as they were', () => {
  let seed = 11;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 1000; i += 1) {
    const x = anyExpr(chance, 1 + (i % 5));
    assert.ok(same(formulaOf(stepsOf(x)), x), JSON.stringify(x));
  }
});
