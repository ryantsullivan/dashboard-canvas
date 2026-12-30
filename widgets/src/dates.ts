// Dates that somebody picks. A saved "Last 28 days" stays that: which days it is comes from the last day of the data,
// and which days a month or a year has from the calendar of the model, which only the metrics engine knows.
import type { MetricAnswer, MetricDay, MetricFilter, MetricQuestion } from '@canvas/design/metrics';
import { daysText } from './text.ts';

export type Period = 'week' | 'month' | 'quarter' | 'year';

export type DatePick =
  | { last: number }
  /** The period that the last day of the data is in. */
  | { this: Period }
  /** The whole one before it. */
  | { before: Period }
  | { from: MetricDay; to: MetricDay };

/** The days that a pick comes to, and the filter that says so. */
export interface Dates {
  from: MetricDay;
  to: MetricDay;
  where: MetricFilter;
}

export const PRESETS: readonly DatePick[] = [
  { last: 7 },
  { last: 28 },
  { last: 90 },
  { this: 'month' },
  { before: 'month' },
  { this: 'quarter' },
  { before: 'quarter' },
  { this: 'year' },
  { before: 'year' },
];

export function pickText(pick: DatePick | null): string {
  if (!pick) return 'All dates';
  if ('last' in pick) return pick.last === 1 ? 'Last day' : `Last ${pick.last} days`;
  if ('this' in pick) return `This ${pick.this}`;
  if ('before' in pick) return `Last ${pick.before}`;
  return daysText(pick.from, pick.to);
}

export const samePick = (a: DatePick | null, b: DatePick | null): boolean =>
  pickText(a) === pickText(b);

const DAY = 864e5;
const time = (day: MetricDay) => Date.parse(`${day}T00:00:00Z`);

export const addDays = (day: MetricDay, days: number): MetricDay =>
  new Date(time(day) + days * DAY).toISOString().slice(0, 10);

/** The same day some months on, or the last one of a shorter month. */
export function addMonths(day: MetricDay, months: number): MetricDay {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** From 0 for Sunday. */
export const weekday = (day: MetricDay): number => new Date(time(day)).getUTCDay();

/** The weeks of a month, whole, from the day on which a week starts. */
export function weeksOf(day: MetricDay, weekStart: number): MetricDay[][] {
  const first = `${day.slice(0, 7)}-01`;
  const last = addDays(addMonths(first, 1), -1);
  let at = addDays(first, -((weekday(first) - weekStart + 7) % 7));
  const weeks: MetricDay[][] = [];
  while (at <= last) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(at, i)));
    at = addDays(at, 7);
  }
  return weeks;
}

const PERIOD_FIELD: Record<Period, string> = {
  week: 'Calendar[Week]',
  month: 'Calendar[Month]',
  quarter: 'Calendar[Quarter]',
  year: 'Calendar[Year]',
};

const periodOf = (pick: DatePick): Period | undefined =>
  'this' in pick ? pick.this : 'before' in pick ? pick.before : undefined;

const between = (from: MetricDay, to: MetricDay): Dates => ({
  from,
  to,
  where: `Calendar[Date] BETWEEN ${from} AND ${to}`,
});

/**
 * What has to be asked first to know the days of a pick, or nothing. `day` is the last day of the data, and `of` a
 * metric whose data goes up to it.
 */
export function datesQuestion(
  pick: DatePick,
  day: MetricDay,
  of: MetricQuestion['metrics'][number],
): MetricQuestion | null {
  const period = periodOf(pick);
  if (!period) return null;
  const field = PERIOD_FIELD[period];
  return {
    metrics: [of],
    by: [field],
    where: [`Calendar[Date] BETWEEN ${addDays(day, -800)} AND ${day}`],
    order: [{ by: field, down: true }],
    limit: 2,
  };
}

/** The days of a pick, or `null` when the data has none for it. */
export function datesOf(pick: DatePick, day: MetricDay, answer?: MetricAnswer): Dates | null {
  if ('last' in pick) return between(addDays(day, 1 - pick.last), day);
  if ('from' in pick) return between(pick.from, pick.to);
  const [now, before] = (answer?.rows ?? []).map(([value]) =>
    value && typeof value === 'object' && 'from' in value ? value : undefined,
  );
  if (!now || now.from > day || now.to < day) return null;
  const period = 'this' in pick ? now : before;
  // A period without data is left out of an answer, and the one before that is not the last one.
  if (!period || (period !== now && addDays(period.to, 1) !== now.from)) return null;
  const { from, to } = period;
  return { from, to, where: { field: PERIOD_FIELD[periodOf(pick)!], is: [period] } };
}

const NAMES = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

/** A day as people type it: 2026-06-17, 17 Jun 2026 or June 17, 2026. 6/7/2026 could be two days, and is none. */
export function readDay(text: string): MetricDay | null {
  const words = text.trim().toLowerCase();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(words);
  const named = /^(\d{1,2})\.? ([a-z]{3,})\.?,? (\d{4})$/.exec(words);
  const american = /^([a-z]{3,})\.? (\d{1,2}),? (\d{4})$/.exec(words);
  const [y, month, d] = iso
    ? [iso[1], iso[2], iso[3]]
    : named
      ? [named[3], named[2], named[1]]
      : american
        ? [american[3], american[1], american[2]]
        : [];
  if (!y || !month || !d) return null;
  const m = iso ? Number(month) : NAMES.indexOf(month.slice(0, 3)) + 1;
  const day = `${y}-${String(m).padStart(2, '0')}-${d.padStart(2, '0')}`;
  // 31 June is no day.
  const at = time(day);
  return Number.isNaN(at) || addDays(day, 0) !== day ? null : day;
}
