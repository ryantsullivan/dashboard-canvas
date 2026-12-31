// Values of an answer in words. A value that is an error or a blank is never written as a number.
import type {
  MetricColumn,
  MetricError,
  MetricFormat,
  MetricNote,
  MetricValue,
} from '@canvas/design/metrics';

/** `numbers.*` of the shared chart settings, and the sign of the money. */
export interface Numbers {
  decimals?: number;
  unit?: 'ones' | 'thousands' | 'millions' | 'billions';
  /** What stands before an amount of money. */
  money?: string;
}

const UNITS = {
  ones: [1, ''],
  thousands: [1e3, 'K'],
  millions: [1e6, 'M'],
  billions: [1e9, 'B'],
} as const;

export const ERRORS: Record<MetricError, string> = {
  divided_by_zero: 'This would divide by zero.',
  needs_period: 'Pick dates to see this.',
  bad_value: 'A value in the source is an error.',
};

export const isError = (value: MetricValue | undefined): value is { error: MetricError } =>
  typeof value === 'object' && value !== null && 'error' in value;

/** How many decimals tell these numbers apart, where neither the metric nor the person says it. */
export function placesFor(values: readonly number[], format?: MetricFormat): number {
  if (format) return format.places ?? (format.kind === 'percent' ? 1 : 0);
  if (values.every(Number.isInteger)) return 0;
  return values.some((n) => Math.abs(n) >= 1) ? 2 : 3;
}

/**
 * The same for numbers that stand together, as in a column or on a chart. From a thousand on there are no cents, as on a big
 * number, unless a small one beside it would lose too much.
 */
export function placesForAll(
  values: readonly number[],
  format?: MetricFormat,
  /** Those without the total, which is large by itself. */
  shown = values,
): number {
  const sizes = shown.map(Math.abs).filter((size) => size > 0);
  const isLarge = sizes.some((size) => size >= 1e3) && sizes.every((size) => size >= 10);
  return !format && isLarge ? 0 : placesFor(values, format);
}

function written(n: number, places: number, format: MetricFormat | undefined, numbers: Numbers) {
  const isPercent = format?.kind === 'percent';
  const [size, letter] = UNITS[(!isPercent && numbers.unit) || 'ones'];
  const text = new Intl.NumberFormat('en-US', {
    style: isPercent ? 'percent' : 'decimal',
    minimumFractionDigits: places,
    maximumFractionDigits: places,
    // What rounds to zero has no minus.
    signDisplay: 'negative',
  }).format(n / size);
  if (format?.kind !== 'currency') return text + letter;
  const money = numbers.money ?? '$';
  return text.startsWith('-') ? `-${money}${text.slice(1)}${letter}` : money + text + letter;
}

/** A number in full. */
export function numberText(
  n: number,
  format?: MetricFormat,
  numbers: Numbers = {},
  places = placesFor([n], format),
): string {
  const { decimals, unit } = numbers;
  const short = unit && unit !== 'ones' && format?.kind !== 'percent';
  return written(n, decimals ?? (short ? 1 : places), format, numbers);
}

/** A number to read at a glance: millions as 1.08M, and no cents from a thousand on. */
export function shortText(n: number, format?: MetricFormat, numbers: Numbers = {}): string {
  const size = Math.abs(n);
  if (numbers.unit || format?.kind === 'percent' || size < 1e3)
    return numberText(n, format, numbers);
  // From where rounding would write a thousand of the smaller unit.
  const unit = size >= 999.995e6 ? 'billions' : size >= 999_999.5 ? 'millions' : 'ones';
  const places = numbers.decimals ?? (unit === 'ones' ? 0 : 2);
  return written(n, places, format, { ...numbers, unit });
}

/** The name of a field without its table: `Shops[Region]` is Region. */
export const fieldName = (field: string): string =>
  /\[(.*)\]$/.exec(field)?.[1]?.replace(/''/g, "'") ?? field;

export function columnName(column: MetricColumn): string {
  if ('field' in column) return fieldName(column.field.name);
  const { name, label } = column.metric;
  const words = name.replace(/_/g, ' ').trim();
  return label ?? words.charAt(0).toUpperCase() + words.slice(1);
}

const decimalsOf = (n: number): number => (String(+n.toFixed(9)).split('.')[1] ?? '').length;

/** Every value but a blank, which each place shows in its own way. */
export function valueText(
  value: MetricValue,
  format?: MetricFormat,
  numbers?: Numbers,
  places?: number,
): string {
  if (value === null) return '';
  if (typeof value === 'number') return numberText(value, format, numbers, places);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return isDay(value) ? dayText(value) : value;
  if ('error' in value) return 'Error';
  if ('rest' in value) return value.rest === 1 ? '1 other' : `${value.rest} others`;
  if ('name' in value) return value.name;
  const { least, below } = endsText(value, format, numbers, places);
  if (below === undefined) return `${least} and up`;
  return least === undefined ? `Below ${below}` : `${least} to ${below}`;
}

/** The two numbers of a range, with as many decimals as both need: 0.5 and 1.0. An open one has only one. */
export function endsText(
  { least, below }: Range,
  format?: MetricFormat,
  numbers?: Numbers,
  places?: number,
): { least?: string; below?: string } {
  const ends = [least, below].filter((n) => n !== undefined);
  const needed = Math.max(...ends.map((n) => decimalsOf(format?.kind === 'percent' ? n * 100 : n)));
  const own = needed && format?.kind === 'currency' ? Math.max(2, needed) : needed;
  const number = (n: number) => numberText(n, format, numbers, places ?? own);
  return {
    ...(least !== undefined && { least: number(least) }),
    ...(below !== undefined && { below: number(below) }),
  };
}

export const BLANK = 'Blank';

/** A value that names something, such as a shop or a month. */
export const nameText = (value: MetricValue, format?: MetricFormat, numbers?: Numbers): string =>
  value === null || value === '' ? BLANK : valueText(value, format, numbers);

interface Range {
  least?: number;
  below?: number;
}

/** Numbers from one to another, as a histogram has them. */
export const isRange = (
  value: MetricValue,
): value is Extract<MetricValue, { least: number } | { below: number }> & Range =>
  typeof value === 'object' && value !== null && ('least' in value || 'below' in value);

/** The same for two values that say the same, whichever answer they came with. */
export const keyOf = (value: MetricValue): string =>
  typeof value === 'object' && value && 'from' in value
    ? `${value.from} ${value.to}`
    : JSON.stringify(value);

const isDay = (text: string) => /^\d{4}-\d\d-\d\d$/.test(text);
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** A day as the metrics engine names its weeks and months: 17 Jun 2026. */
export function dayText(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/**
 * "data to 17 Jun": the data stops there, within a period or before that of a target. A page says it the same way
 * everywhere, in these few words. The year and the reason are in the tooltip.
 */
export const dataTo = ({ code, until }: MetricNote): string | undefined =>
  until && (code === 'uneven_end' || code === 'part_period')
    ? `data to ${dayText(until).split(' ').slice(0, 2).join(' ')}`
    : undefined;

const nameIn = (field: string) => field.slice(field.indexOf('[') + 1).replace(/\]$/, '');
/** Whether a number takes such rows together itself, and not only the parts of a chart do. */
const isInNumber = ({ message }: MetricNote) => message.includes('more than once');

export const OVERLAP = 'Parts overlap, so they do not add up to the total';

/** That rows count under more than one value, such as the sales of a customer with two tags. */
export const sharedShort = (note: MetricNote): string =>
  isInNumber(note) ? 'Some rows count more than once' : OVERLAP;

/** The same in a sentence, with the name of the field. */
export function sharedText(note: MetricNote): string {
  const [, table] = /^Some rows of (.+?) count for/.exec(note.message) ?? [];
  const rows = `Some rows${table ? ` of ${table}` : ''} have more than one ${nameIn(note.field ?? '')}`;
  return isInNumber(note)
    ? `${rows}, and this number counts them for each.`
    : `${rows}. They count under each, and once in the total.`;
}

/** What a reader should know: a sentence, or a few words for one or more sentences. */
export type Said = string | { short: string; all: string[] };

/** The notes of an answer, those about where the data stops as one. */
export function saysOf(notes: MetricNote[]): Said[] {
  const all = (some: MetricNote[]) => [...new Set(some.map(({ message }) => message))];
  const shorts = [...new Set(notes.flatMap((note) => dataTo(note) ?? []))];
  const shared = notes.filter(({ code }) => code === 'overlap');
  return [
    ...all(notes.filter((note) => !dataTo(note) && note.code !== 'overlap')),
    ...[...new Set(shared.map(sharedShort))].map((short) => ({
      short,
      all: [
        ...new Set(
          shared.filter((note) => sharedShort(note) === short).map((note) => sharedText(note)),
        ),
      ],
    })),
    ...shorts.map((short) => ({
      short: short[0]!.toUpperCase() + short.slice(1),
      all: all(notes.filter((note) => dataTo(note) === short)),
    })),
  ];
}

/** Two days, and nothing said twice: 3 – 17 Jun 2026. */
export function daysText(from: string, to: string): string {
  if (from === to) return dayText(to);
  const [day, month, year] = dayText(from).split(' ') as [string, string, string];
  const start =
    from.slice(0, 7) === to.slice(0, 7)
      ? day
      : from.slice(0, 4) === to.slice(0, 4)
        ? `${day} ${month}`
        : `${day} ${month} ${year}`;
  return `${start} – ${dayText(to)}`;
}
