import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MetricLink } from '@canvas/design/metrics';
import { arranged, linkOf, linkProblem, severalOf, shownOf, type LinkIn } from '../src/links.ts';

const link = (from: string, to: string): LinkIn => ({
  key: `${from} ${to}`,
  from: [from],
  to: [to],
});
const SHOPS = [link('Sales[Shop]', 'Shops[Shop]'), link('Shops[Region]', 'Regions[Region]')];
const fit = (rows: number, unmatched = 0, repeats = false): MetricLink => ({
  ...{ link: '', rows, unmatched, examples: [] },
  ...(repeats && { problem: { code: 'repeated_key' as const, message: 'Twice.' } }),
});

test('a second way between two tables is refused, wherever it would begin', () => {
  const says = (from: string, to: string) => linkProblem(SHOPS, [from], [to]);
  assert.equal(says('Sales[Shop]', 'Sales[Place]'), 'A table cannot be linked to itself.');
  assert.equal(says('Shops[Shop]', 'Sales[Shop]'), 'Shops and Sales are linked already.');
  assert.match(says('Regions[Region]', 'Sales[Region]')!, /Sales leads to Regions already/);
  assert.match(
    says('Sales[Region]', 'Regions[Region]')!,
    /Sales would lead to Regions in two ways/,
  );
  assert.equal(says('Targets[Shop]', 'Shops[Shop]'), null);
  // Two tables that meet in a third are fine until one of them leads to the other.
  const both = [...SHOPS, link('Targets[Region]', 'Regions[Region]')];
  assert.match(
    linkProblem(both, ['Sales[Plan]'], ['Targets[Plan]'])!,
    /Sales would lead to Regions/,
  );
});

test('a link goes to the table that has each value once, whichever was picked first', () => {
  const rows = (from: string[]) => (from[0]!.startsWith('Sales') ? fit(100, 3) : fit(4, 0, true));
  const right = { from: ['Sales[Shop]'], to: ['Shops[Shop]'] };
  assert.deepEqual(linkOf(['Sales[Shop]'], ['Shops[Shop]'], [], rows), right);
  assert.deepEqual(linkOf(['Shops[Shop]'], ['Sales[Shop]'], [], rows), right);
  assert.deepEqual(
    linkOf(['Sales[Shop]'], ['Targets[Shop]'], [], () => fit(9, 0, true)),
    { repeats: 'Twice.' },
  );
  // Where both have each value once, the one with a match for every row leads to the other.
  const part = (from: string[]) => (from[0]!.startsWith('Few') ? fit(5) : fit(9, 4));
  assert.deepEqual(linkOf(['All[Id]'], ['Few[Id]'], [], part), {
    from: ['Few[Id]'],
    to: ['All[Id]'],
  });
});

test('tables stand left of what they lead to, and none lies over another', () => {
  const tables = ['Shops', 'Sales', 'Regions', 'Targets', 'Notes'].map((name) => ({
    name,
    height: 200,
  }));
  const spots = arranged(tables, [...SHOPS, link('Targets[Shop]', 'Shops[Shop]')]);
  const x = (name: string) => spots.get(name)!.x;
  assert.ok(x('Sales') < x('Shops') && x('Shops') < x('Regions'));
  assert.equal(x('Sales'), x('Targets'));
  const all = [...spots.values()];
  assert.equal(all.length, 5);
  all.forEach((a, at) =>
    all
      .slice(at + 1)
      .forEach((b) => assert.ok(Math.abs(a.x - b.x) >= 224 || Math.abs(a.y - b.y) >= 200)),
  );
  // A circle that somebody wrote into the file still comes to an end.
  assert.equal(arranged(tables, [...SHOPS, link('Regions[Id]', 'Sales[Id]')]).size, 5);
});

test('a card shows its first fields, and always those with a link', () => {
  const columns = 'abcdefghij'.split('').map((name) => ({ name, kind: 'text' as const }));
  const table = { key: 'table t', name: 'T', columns };
  const names = (isWhole: boolean) =>
    shownOf(table, [link('T[j]', 'U[j]')], isWhole)
      .map(({ name }) => name)
      .join('');
  assert.equal(names(false), 'abcdej');
  assert.equal(names(true), 'abcdefghij');
});

test('a row can match several, where that leaves one way for each number', () => {
  const both = (from: string, to: string, links = SHOPS) => severalOf([from], [to], links);
  const tags = { ...link('Sales[Customer]', 'Tags[Customer]'), both: true };
  assert.deepEqual(both('Sales[Customer]', 'Tags[Customer]'), {
    from: ['Sales[Customer]'],
    to: ['Tags[Customer]'],
    both: true,
  });
  const says = (made: ReturnType<typeof both>) => ('problem' in made ? made.problem : '');
  assert.equal(says(both('Shops[Shop]', 'Sales[Shop]')), 'Shops and Sales are linked already.');
  assert.match(says(both('Sales[Region]', 'Regions[Region]')), /Sales leads to Regions already/);
  assert.match(says(both('Calendar[Weekday]', 'Tags[Day]')), /^The calendar has each day once/);
  // From sales to tags directly, and by the shops.
  assert.match(says(both('Shops[Shop]', 'Tags[Shop]', [...SHOPS, tags])), /in two ways/);
  // A plain link can bring a second way too.
  assert.match(
    linkProblem([...SHOPS, tags], ['Shops[Tag]'], ['Tags[Tag]'])!,
    /in two ways|leads to/,
  );
  assert.equal(linkProblem([...SHOPS, tags], ['Targets[Shop]'], ['Shops[Shop]']), null);
});
