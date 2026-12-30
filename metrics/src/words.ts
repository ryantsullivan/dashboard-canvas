// What the words of the language are called in the menus.
import type { Earlier, How, Join, Sum, Unit, What, Window } from './formula.ts';
import type { MetricKind } from '@canvas/design/metrics';

/** What a field or a formula gives. `number` stands for decimals too, and `date` for times. */
export type Sort = 'number' | 'text' | 'bool' | 'date';

export const sortOfKind = (kind: MetricKind): Sort =>
  kind === 'decimal' ? 'number' : kind === 'datetime' ? 'date' : kind;

export const WHATS: [what: What, name: string, takes: Sort[]][] = [
  ['sum', 'Sum', ['number']],
  ['average', 'Average', ['number']],
  ['min', 'Lowest', ['number', 'date']],
  ['max', 'Highest', ['number', 'date']],
  ['median', 'Median', ['number']],
  ['percentile', 'Percentile', ['number']],
  ['stdev', 'Spread', ['number']],
  ['count', 'Count', ['number', 'text', 'bool', 'date']],
  ['countunique', 'Unique count', ['number', 'text', 'bool', 'date']],
  ['last', 'Last day', ['number']],
  ['first', 'First day', ['number']],
];

export const whatName = (what: What, sort: Sort = 'number'): string => {
  if (sort === 'date' && what === 'min') return 'Earliest';
  if (sort === 'date' && what === 'max') return 'Latest';
  return WHATS.find(([one]) => one === what)![1];
};

export const SUMS: [op: Sum, name: string][] = [
  ['+', 'Plus'],
  ['-', 'Minus'],
  ['*', 'Times'],
  ['/', 'Divided by'],
];

export const UNITS: Unit[] = ['day', 'week', 'month', 'quarter', 'year'];
export const upper = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const unitName = (unit: Unit, n: number): string => (n === 1 ? unit : `${unit}s`);

export function earlierText(when: Earlier): string {
  if (when === 'previous') return 'the period before';
  const { n, unit } = when.ago;
  if (n > 1) return `${n} ${unit}s earlier`;
  return unit === 'day' ? 'the day before' : `last ${unit}`;
}

export function windowText(window: Window): string {
  if (window === 'all_to_date') return 'all to date';
  if ('to_date' in window) return `${window.to_date.unit} to date`;
  const { n, unit } = window.last;
  return n === 1 ? `last ${unit}` : `last ${n} ${unit}s`;
}

export const JOINS: [join: Join, name: string][] = [
  ['all', 'All of these'],
  ['any', 'Any of these'],
  ['none', 'None of these'],
  ['not all', 'Not all of these'],
];

type Compared = [how: How, not: boolean, name: string];
const BLANK: Compared[] = [
  ['blank', false, 'is blank'],
  ['blank', true, 'is filled'],
];
const IS: Compared[] = [
  ['is', false, 'is'],
  ['is', true, 'is not'],
];

/** The ways to compare, in groups, for what stands on the left. */
export const HOWS: Record<Sort, Compared[][]> = {
  text: [
    IS,
    [
      ['contains', false, 'contains'],
      ['contains', true, 'does not contain'],
      ['starts', false, 'starts with'],
      ['starts', true, 'does not start with'],
    ],
    BLANK,
  ],
  number: [
    IS,
    [
      ['>', false, 'is more than'],
      ['>=', false, 'is at least'],
      ['<', false, 'is less than'],
      ['<=', false, 'is at most'],
      ['between', false, 'is between'],
      ['between', true, 'is not between'],
    ],
    BLANK,
  ],
  date: [
    IS,
    [
      ['>=', false, 'is from'],
      ['>', false, 'is after'],
      ['<=', false, 'is up to'],
      ['<', false, 'is before'],
      ['between', false, 'is between'],
      ['between', true, 'is not between'],
    ],
    BLANK,
  ],
  bool: [
    [
      ['yes', false, 'is yes'],
      ['yes', true, 'is no'],
    ],
    BLANK,
  ],
};

export function howName(sort: Sort, how: How, not: boolean): string {
  const all = [...HOWS[sort], ...HOWS.bool].flat();
  const found = all.find(([one, turned]) => one === how && turned === not);
  if (found) return found[2];
  // `NOT a > b` has no word of its own.
  const plain = all.find(([one]) => one === how)?.[2] ?? how;
  return not ? plain.replace(/^is /, 'is not ') : plain;
}

export const KIND_SIGNS: Record<Sort, [sign: string, name: string]> = {
  number: ['123', 'number'],
  text: ['abc', 'text'],
  date: ['day', 'date'],
  bool: ['y/n', 'yes or no'],
};
