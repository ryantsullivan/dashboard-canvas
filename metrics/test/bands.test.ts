import assert from 'node:assert/strict';
import { test } from 'node:test';
import { another, bandsOf, formulaOfBands, halfway, type Bands } from '../src/bands.ts';
import { after, stepsOf, type Expr } from '../src/formula.ts';

const of: Expr = { field: 'Tickets[Days]' };
const namesIn = (x: Expr): string[] =>
  'call' in x
    ? [...namesIn(x.call[1][1]!), ...namesIn(x.call[1][2]!)]
    : 'text' in x
      ? [x.text]
      : [];

test('groups are a formula and come back as the same groups', () => {
  const bands: Bands = { of, op: '<=', groups: [{ to: '7' }, { to: '30', name: 'A while' }] };
  const formula = formulaOfBands(bands);
  assert.deepEqual(namesIn(formula), ['Up to 7', 'A while', 'Over 30']);
  assert.deepEqual(bandsOf(formula), bands);
});

test('a name goes along with its limits until somebody gives one, and the order is that of the limits', () => {
  const bands: Bands = {
    of,
    op: '<',
    groups: [{ to: '30', name: 'A while' }, { to: '7' }],
    rest: 'Long',
  };
  const formula = formulaOfBands(bands);
  assert.deepEqual(namesIn(formula), ['Under 7', 'A while', 'Long']);
  assert.deepEqual(
    bandsOf(formula)!.groups.map(({ to }) => to),
    ['7', '30'],
  );
});

test('any other formula is none', () => {
  const small: Expr = { two: ['<=', of, { number: '7' }] };
  const no = [
    of,
    { call: ['if', [small, { text: 'Small' }]] },
    { call: ['if', [small, of, { text: 'Large' }]] },
    { call: ['if', [{ is_blank: of }, { text: 'Open' }, { text: 'Closed' }]] },
    // The second limit is below the first, so its group is empty.
    {
      call: [
        'if',
        [
          small,
          { text: 'A' },
          { call: ['if', [{ two: ['<=', of, { number: '5' }] }, { text: 'B' }, { text: 'C' }]] },
        ],
      ],
    },
  ] as Expr[];
  for (const one of no) assert.equal(bandsOf(one), null);
});

test('limits begin at round numbers inside of the data', () => {
  assert.equal(halfway(0, 100), '50');
  assert.equal(halfway(3, 5), '4');
  assert.equal(halfway(0, 0.3), '0.1');
  assert.equal(halfway(5, 5), '6');
  const one = another({ of, op: '<=', groups: [{ to: '50' }] }, 100);
  assert.equal(one.groups[1]!.to, '80');
  assert.equal(another(one, 80).groups[2]!.to, '110');
});

test('times are steps, and come back as they were', () => {
  const time: Expr = { field: 'Runs[Planned]' };
  const all: Expr[] = [
    { call: ['hour', [time]] },
    { call: ['day', [time]] },
    { call: ['seconds', [time]] },
    { call: ['seconds', [time, { field: 'Runs[Actual]' }]] },
  ];
  for (const x of all) {
    const { base, steps } = stepsOf(x);
    assert.deepEqual(base, time);
    assert.deepEqual(steps.reduce(after, base), x);
  }
});
