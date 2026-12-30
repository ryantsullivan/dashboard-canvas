import assert from 'node:assert/strict';
import { test } from 'node:test';
import { levelsProblem, moved, settled, withLevel, type LevelsIn } from '../src/levels.ts';

const [REGION, CITY, SHOP] = ['Shops[Region]', 'Shops[City]', 'Shops[Shop]'];
const places: LevelsIn = { key: 'level shops[region]', fields: [REGION, SHOP], label: 'Places' };

test('a field opens only one thing, whichever hierarchy says it', () => {
  const says = (...fields: string[]) => levelsProblem(fields, [places]);
  assert.equal(says(CITY, SHOP), null);
  assert.equal(says(REGION, CITY), 'Places begins with Region already.');
  assert.equal(says(CITY, REGION, SHOP), null);
  assert.equal(says(CITY, REGION, 'Shops[Size]'), 'Region opens Shop already, in Places.');
  assert.equal(says(SHOP, REGION), 'Shop would open into itself.');
  assert.equal(says(CITY, CITY), 'City is in it already.');
  assert.equal(levelsProblem([REGION, CITY, SHOP], []), null);
});

test('a new level goes above the first one with more values, and at the end otherwise', () => {
  const counts: Record<string, number> = { [REGION]: 4, [CITY]: 9, [SHOP]: 12 };
  const count = (field: string) => counts[field] ?? null;
  assert.deepEqual(withLevel([SHOP], REGION, count), [REGION, SHOP]);
  assert.deepEqual(withLevel([REGION, SHOP], CITY, count), [REGION, CITY, SHOP]);
  assert.deepEqual(withLevel([REGION], SHOP, count), [REGION, SHOP]);
  // Without its rows there is nothing to go by.
  assert.deepEqual(withLevel([REGION, SHOP], 'Shops[Size]', count), [REGION, SHOP, 'Shops[Size]']);
});

test('a level moves to the place where it was let go', () => {
  assert.deepEqual(moved(['a', 'b', 'c'], 0, 2), ['b', 'a', 'c']);
  assert.deepEqual(moved(['a', 'b', 'c'], 0, 3), ['b', 'c', 'a']);
  assert.deepEqual(moved(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(moved(['a', 'b', 'c'], 1, 1), ['a', 'b', 'c']);
});

test('a column that is linked is the one that it leads to', () => {
  const links = [
    { from: ['Sales[Shop]'], to: [SHOP] },
    { from: ['Rota[Shop]', 'Rota[Day]'], to: ['Days[Shop]', 'Days[Day]'] },
  ];
  assert.equal(settled('Sales[Shop]', links), SHOP);
  assert.equal(settled('Rota[Shop]', links), 'Rota[Shop]');
});
