// What a bar, a point or a row of a table stands for: a value for each field that its chart is divided by.
import type {
  MetricField,
  MetricGroup,
  MetricRanges,
  MetricUnit,
  MetricValue,
} from '@canvas/design/metrics';

export interface Level {
  field: MetricField;
  each?: MetricUnit;
  /** Numbers in ranges, which open into nothing. A value is then a range, and says all that a filter needs. */
  ranges?: number | 'auto' | MetricRanges;
}

/** One value that a chart is divided by, such as Q2 or Old Mill. */
export interface Part {
  level: Level;
  value: MetricValue;
  /** For the rest of a top five: the values that are not in it. */
  except?: MetricValue[];
  /** The bar that was opened to show this one. */
  under?: Part;
}

/** One part for each field that the chart is divided by, in the order of its question. All of them hold. */
export type Mark = Part[];

export const levelOf = (group: MetricGroup): Level =>
  typeof group === 'string'
    ? { field: group }
    : {
        field: group.field,
        each: group.each,
        ...(group.ranges !== undefined && { ranges: group.ranges }),
      };

export const groupOf = ({ field, each, ranges }: Level): MetricGroup => {
  if (ranges !== undefined) return { field, ranges };
  return each ? { field, each } : field;
};

/** A field without what makes no difference to the language: capitals, and quotes around the table. */
export function fieldKey(field: MetricField): string {
  const [, table = '', own = ''] = /^\s*(.*?)\s*\[(.*)\]\s*$/s.exec(field) ?? [];
  const name = /^'(.*)'$/s.exec(table)?.[1]?.replaceAll("''", "'") ?? table;
  return `${name}[${own.trim()}]`.toLowerCase();
}

export const levelKey = ({ field, each }: Level): string => `${fieldKey(field)} ${each ?? ''}`;

export function valueKey(value: MetricValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if ('from' in value) return `${value.from}/${value.to}`;
  if ('rest' in value) return 'rest';
  if ('least' in value || 'below' in value) return `range ${JSON.stringify(value)}`;
  return 'n' in value ? `n${value.n}` : 'error';
}

export function partKey({ level, value, except, under }: Part): string {
  const others = except ? except.map(valueKey).sort() : [];
  return JSON.stringify([levelKey(level), valueKey(value), others, under ? partKey(under) : '']);
}

export const markKey = (mark: Mark): string => JSON.stringify(mark.map(partKey));

/** The part and what it was opened from, from the outside in. */
export const trailOf = (part: Part): Part[] => [...(part.under ? trailOf(part.under) : []), part];

/** Whether the first mark is the second one, or a piece of it. */
export const isIn = (mark: Mark, whole: Mark): boolean =>
  whole.every((one) => {
    const key = partKey(one);
    const field = fieldKey(one.level.field);
    return mark.some((part) => {
      const trail = trailOf(part);
      // Which values the rest of a top five has can change after it was opened, so the value itself is asked.
      const own =
        one.except && trail.find((step) => !step.except && fieldKey(step.level.field) === field);
      return own ? isWithin(own.value, one) : trail.some((step) => partKey(step) === key);
    });
  });

const UNITS: MetricUnit[] = ['year', 'quarter', 'month', 'week', 'day'];

/** A stretch of time, and the field that it belongs to. */
export function timeOf({ field, each }: Level): { of: string; unit: MetricUnit } | undefined {
  const key = fieldKey(field);
  if (each) return { of: key, unit: each };
  const name = /^calendar\[(.*)\]$/.exec(key)?.[1];
  const unit = name === 'date' ? 'day' : UNITS.find((one) => one === name);
  return unit && { of: 'calendar', unit };
}

/** The level of time below this one, by the same calendar. */
export function finer(level: Level): Level | undefined {
  const time = timeOf(level);
  const unit = time && UNITS[UNITS.indexOf(time.unit) + 1];
  if (!unit) return undefined;
  if (level.each) return { field: level.field, each: unit };
  const name = unit === 'day' ? 'Date' : unit[0]!.toUpperCase() + unit.slice(1);
  return { field: `Calendar[${name}]` };
}

/**
 * Whether a value of the lower level says already which value of the upper one it is in. A month is in one year,
 * but a week can be in two months, and two regions can each have a shop of the same name.
 */
export function saysAlready(lower: Level, upper: Part): boolean {
  if (upper.except) return fieldKey(lower.field) === fieldKey(upper.level.field);
  const [low, up] = [timeOf(lower), timeOf(upper.level)];
  if (!low || !up || low.of !== up.of) return false;
  return low.unit === 'day' || (low.unit !== 'week' && up.unit !== 'week');
}

/** Whether a value is in the part, for a level that `saysAlready`. */
export function isWithin(value: MetricValue, { value: whole, except }: Part): boolean {
  if (except) return !except.some((one) => valueKey(one) === valueKey(value));
  if (value === null || whole === null) return value === whole;
  if (typeof whole !== 'object' || !('from' in whole)) return valueKey(value) === valueKey(whole);
  const day = typeof value === 'object' && 'from' in value ? value.from : String(value);
  return whole.from <= day && day <= whole.to;
}

/** The parts of a trail that a question has to name, beside the lowest level itself. */
export const needed = (above: Part[], lowest: Level): Part[] =>
  above.filter(
    (part, i) =>
      ![...above.slice(i + 1).map((p) => p.level), lowest].some((l) => saysAlready(l, part)),
  );

/** What people read for a value. */
export function textOf(value: MetricValue): string {
  if (value === null) return 'Blank';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value !== 'object') return String(value);
  if ('name' in value) return value.name;
  if ('below' in value)
    return 'least' in value ? `${value.least} to ${value.below}` : `Below ${value.below}`;
  if ('least' in value) return `${value.least} and up`;
  return 'rest' in value ? 'All others' : 'Error';
}
