import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MetricValue } from '@canvas/design/metrics';
import { filtersOf } from '../src/filters.ts';
import type { Mark, Part } from '../src/mark.ts';
import { sameAs, type Ties } from '../src/page.ts';

const part = (field: string, value: MetricValue, more: Partial<Part> = {}): Part => ({
  level: { field },
  value,
  ...more,
});
const region = (name: string) => part('Shops[Region]', name);
const june: MetricValue = { from: '2026-06-01', to: '2026-06-30', name: 'Jun 2026' };
const july: MetricValue = { from: '2026-07-01', to: '2026-07-31', name: 'Jul 2026' };
const month = (value: MetricValue) => part('Calendar[Month]', value);

const filters = (marks: Mark[], fields?: string[], ties: Ties = {}) =>
  filtersOf(marks, (field) => !fields || fields.includes(field), sameAs(ties));

test('each field is a filter of its own, with the values as the answer gave them', () => {
  assert.deepEqual(filters([[region('North'), month(june)]]), {
    filters: [
      { field: 'Shops[Region]', is: ['North'] },
      { field: 'Calendar[Month]', is: [june] },
    ],
    isMixed: false,
  });
  assert.deepEqual(filters([[region('North')], [region('South')]])?.filters, [
    { field: 'Shops[Region]', is: ['North', 'South'] },
  ]);
});

test('four marks that are all pairs are two filters, and two that are not are one', () => {
  const pairs = ['North', 'South'].flatMap((name) =>
    [june, july].map((value) => [region(name), month(value)]),
  );
  assert.equal(filters(pairs)?.isMixed, false);
  assert.deepEqual(filters([pairs[0]!, pairs[3]!]), {
    filters: [
      '((Shops[Region] = "North") AND (Calendar[Date] BETWEEN 2026-06-01 AND 2026-06-30)) OR ' +
        '((Shops[Region] = "South") AND (Calendar[Date] BETWEEN 2026-07-01 AND 2026-07-31))',
    ],
    isMixed: true,
  });
});

test('the rest of a top five is all but those, and picked beside one of them all but the others', () => {
  const rest = part('Shops[Shop]', { rest: 9 }, { except: ['Old "Mill"', 'Harbor', null] });
  assert.deepEqual(filters([[rest]])?.filters, [
    'NOT (Shops[Shop] IN ("Old ""Mill""", "Harbor") OR Shops[Shop] IS BLANK)',
  ]);
  assert.deepEqual(filters([[rest], [part('Shops[Shop]', null)]])?.filters, [
    'NOT (Shops[Shop] IN ("Old ""Mill""", "Harbor"))',
  ]);
});

test('a field out of reach is looked for at the other ends of its links', () => {
  const ties: Ties = {
    links: [
      ['Sales[Shop]', 'Shops[Shop]'],
      ['Targets[Shop]', 'Shops[Shop]'],
    ],
    dates: ['Sales[Date]'],
  };
  const sold = [part('sales[shop]', 'Harbor')];
  const fields = ['Shops[Shop]', 'Targets[Shop]', 'Calendar[Month]'];
  assert.deepEqual(filters([sold], fields, ties)?.filters, [
    { field: 'Targets[Shop]', is: ['Harbor'] },
  ]);
  assert.deepEqual(filters([sold], ['Shops[Shop]'], ties)?.filters, [
    { field: 'Shops[Shop]', is: ['Harbor'] },
  ]);
  const day = [{ level: { field: 'Sales[Date]', each: 'month' as const }, value: june }];
  assert.deepEqual(filters([day], fields, ties)?.filters, [
    { field: 'Calendar[Month]', is: [june] },
  ]);
});

test('a mark that can be followed only in part is not followed', () => {
  assert.equal(filters([[region('North'), month(june)]], ['Calendar[Month]']), undefined);
});
