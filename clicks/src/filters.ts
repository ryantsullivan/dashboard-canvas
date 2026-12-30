// What is picked, as filters of a question.
import type { MetricField, MetricFilter, MetricValue } from '@canvas/design/metrics';
import {
  levelKey,
  needed,
  timeOf,
  trailOf,
  valueKey,
  type Level,
  type Mark,
  type Part,
} from './mark.ts';

/** Fields that mean the same as this one, the likeliest first. This one is the first. */
export type Same = (level: Level) => Level[];

export interface Filters {
  filters: MetricFilter[];
  /** One filter is about several fields, which some metrics cannot take. */
  isMixed: boolean;
}

/** What a mark says, without what follows from the rest of it. */
export const saidBy = (mark: Mark): Part[] =>
  mark.flatMap((part) => {
    const trail = trailOf(part);
    return [...needed(trail.slice(0, -1), part.level), part];
  });

/**
 * The filters for any of these marks, in fields that `reaches`. Undefined when a field and all that mean the same
 * are out of reach: a filter that holds only in part would show a number that nobody asked for.
 */
export function filtersOf(
  marks: Mark[],
  reaches: (field: MetricField) => boolean,
  same: Same,
): Filters | undefined {
  const ways = new Map<string, Level>();
  const said = marks.map(saidBy);
  for (const { level } of said.flat()) {
    const way = same(level).find((one) => reaches(one.field));
    if (!way) return undefined;
    ways.set(levelKey(level), way);
  }
  const wayOf = (part: Part) => ways.get(levelKey(part.level))!;

  // Each field by itself, when the marks are all pairs of their values. The engine takes that with any metric.
  const [first = []] = said;
  const isAlike = said.every(
    (parts) =>
      parts.length === first.length &&
      parts.every((part, i) => levelKey(part.level) === levelKey(first[i]!.level)),
  );
  if (isAlike) {
    const columns = first.map((_, i) => distinct(said.map((parts) => parts[i]!)));
    if (columns.reduce((all, one) => all * one.length, 1) === said.length)
      return {
        filters: columns.flatMap((parts) => anyOf(wayOf(parts[0]!), parts)),
        isMixed: false,
      };
  }
  const each = said.map((parts) => parts.map((part) => `(${textFor(wayOf(part), part)})`));
  return { filters: [each.map((parts) => `(${parts.join(' AND ')})`).join(' OR ')], isMixed: true };
}

const oneKey = ({ value, except }: Part) =>
  except ? `not ${except.map(valueKey).sort().join()}` : valueKey(value);

const distinct = (parts: Part[]): Part[] => [
  ...new Map(parts.map((part) => [oneKey(part), part])).values(),
];

function anyOf(level: Level, parts: Part[]): MetricFilter[] {
  const values = parts.filter((part) => !part.except).map((part) => part.value);
  const rests = parts.filter((part) => part.except);
  // A range says by itself how wide it is.
  const { ranges: _, ...own } = level;
  if (!rests.length) return [{ ...own, is: values }];
  // With the rest, all but what is neither in it nor picked beside it.
  const outside = rests.map((part) => part.except!);
  const picked = new Set(values.map(valueKey));
  const left = outside[0]!.filter(
    (value) =>
      !picked.has(valueKey(value)) &&
      outside.every((one) => one.some((other) => valueKey(other) === valueKey(value))),
  );
  return left.length ? [noneOf(level.field, left)] : [];
}

const noneOf = (field: MetricField, values: MetricValue[]): string => {
  const filled = values.filter((value) => value !== null);
  const some = [
    ...(filled.length ? [`${field} IN (${filled.map(literal).join(', ')})`] : []),
    ...(filled.length < values.length ? [`${field} IS BLANK`] : []),
  ];
  return `NOT (${some.join(' OR ')})`;
};

function textFor(level: Level, { value, except }: Part): string {
  const { field, each } = level;
  if (except) return noneOf(field, except);
  if (value === null) return `${field} IS BLANK`;
  if (typeof value === 'object' && ('least' in value || 'below' in value)) {
    const ends = [
      ...('least' in value ? [`${field} >= ${literal(value.least)}`] : []),
      ...('below' in value ? [`${field} < ${literal(value.below)}`] : []),
    ];
    return ends.join(' AND ');
  }
  if (!timeOf(level)) return `${field} = ${literal(value)}`;
  const { from, to } =
    typeof value === 'object' && 'from' in value ? value : { from: value, to: value };
  return `${each ? field : 'Calendar[Date]'} BETWEEN ${String(from)} AND ${String(to)}`;
}

function literal(value: MetricValue): string {
  if (typeof value === 'number')
    return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const text = value !== null && typeof value === 'object' && 'name' in value ? value.name : value;
  return `"${String(text).replaceAll('"', '""')}"`;
}

export const filterOnly = (marks: Mark[]): MetricFilter[] =>
  filtersOf(
    marks,
    () => true,
    (level) => [level],
  )!.filters;
