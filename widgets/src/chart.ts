// From an answer to what the shared chart code draws: which column is what, which categories and series there are, and
// how each is written. Nothing is worked out here. What the answer does not have stays blank.
import type { ChartAsked, ChartData, ChartSeries, ChartValue } from '@canvas/design/charts';
import type {
  MetricAnswer,
  MetricColumn,
  MetricDay,
  MetricFormat,
  MetricValue,
} from '@canvas/design/metrics';
import type { ColumnLook } from './questions.ts';
import type { Settings } from './settings.ts';
import {
  OVERLAP,
  dataTo,
  dayText,
  endsText,
  isError,
  isRange,
  keyOf,
  nameText,
  placesForAll,
  saysOf,
  type Said,
} from './text.ts';

/** The charts that are drawn, by their ids in the shared chart code. */
export const CHARTS: readonly string[] = [
  ...['columns', 'bars', 'stacked', 'stacked-share', 'line', 'area', 'stacked-area', 'area-share'],
  ...['combo', 'pie', 'doughnut', 'waterfall', 'funnel', 'scatter', 'bubbles', 'target', 'slope'],
  ...['dots', 'back-to-back', 'pareto', 'range-bars', 'steps'],
  ...['stacks-in-groups', 'histogram'],
];
/** Those that are a table with a column for each value of a field. */
export const CROSSED: readonly string[] = ['cross-tab', 'heat-table'];

/** What a column of the answer does in the chart: `columns` of a `Drawing` in `crates/dash-sentence`. */
export interface ChartColumn extends ColumnLook {
  role: string;
}

/** Which row of the answer has a category in a series. */
export type Grid = (number | undefined)[][];

/** An answer by its categories and series. */
interface Pivot {
  /** Where the values of each are in a row. -1 where there is no such field. */
  at: { category: number; group: number; series: number };
  /** With `group`, a bar of its own for each value of a second field. */
  categories: { key: string; value: MetricValue; group?: { key: string; value: MetricValue } }[];
  /** One without a value, where the chart is not divided into series. */
  series: { key: string; value: MetricValue }[];
  /** By the category, and in it by the series: of all rows, or only of some. */
  gridOf: (rows?: number[]) => Grid;
}

/** More series than this are not looked at one by one. */
const MOST_SORTED = 100;

/**
 * Puts the series in the order that the rows of every category have them in. Where the first job has nobody at the stage
 * Offer, that stage still stands between those that the other jobs have around it. Where the categories do not agree, as
 * when all rows go by size, the series stay in the order in which they were found.
 */
function sortSeries(series: Map<string, unknown>, places: [category: string, one: string][]) {
  if (series.size > MOST_SORTED) return;
  const last = new Map<string, string>();
  const before = new Map([...series.keys()].map((key) => [key, new Set<string>()]));
  for (const [category, one] of places) {
    const previous = last.get(category);
    if (previous !== undefined && previous !== one) before.get(one)!.add(previous);
    last.set(category, one);
  }
  const sorted: string[] = [];
  while (before.size) {
    const next = [...before].find(([, all]) => [...all].every((key) => !before.has(key)));
    if (!next) return;
    before.delete(next[0]);
    sorted.push(next[0]);
  }
  for (const key of sorted) {
    const own = series.get(key);
    series.delete(key);
    series.set(key, own);
  }
}

type KeyOf = (row: number, column: number) => string;

const barKey = (head: string, group: string) => JSON.stringify([head, group]);

function pivot(answer: MetricAnswer, columns: ChartColumn[], key?: KeyOf): Pivot {
  const at = {
    // Along a histogram is a field in ranges. Dots have a metric there.
    category: columns.findIndex(
      ({ role }, c) =>
        role === 'category' ||
        role === 'label' ||
        (role === 'across' && !!answer.columns[c] && 'field' in answer.columns[c]),
    ),
    group: columns.findIndex(({ role }) => role === 'group'),
    series: columns.findIndex(({ role }) => role === 'series'),
  };
  type All = Map<string, Pivot['categories'][number]>;
  const one = (r: number, c: number) => {
    const value = answer.rows[r]![c] ?? null;
    return { key: c < 0 ? '' : (key?.(r, c) ?? keyOf(value)), value };
  };
  const take = (all: All, own: Pivot['categories'][number]) => {
    if (!all.has(own.key)) all.set(own.key, own);
    return own.key;
  };
  const [categories, series]: [All, All] = [new Map(), new Map()];
  const places = answer.rows.map((_, r) => {
    const category = one(r, at.category);
    const group = at.group < 0 ? undefined : one(r, at.group);
    const bar = group ? { ...category, key: barKey(category.key, group.key), group } : category;
    return [take(categories, bar), take(series, one(r, at.series))];
  });
  sortSeries(series, places as [string, string][]);
  const placeOf = (all: Map<string, unknown>) => new Map([...all.keys()].map((one, i) => [one, i]));
  const [c, s] = [placeOf(categories), placeOf(series)];
  const gridOf = (rows = [...places.keys()]): Grid => {
    const grid: Grid = Array.from({ length: c.size }, () =>
      new Array<undefined>(s.size).fill(undefined),
    );
    for (const r of rows) {
      const [category, one] = places[r]!;
      grid[c.get(category!)!]![s.get(one!)!] = r;
    }
    return grid;
  };
  return { at, categories: [...categories.values()], series: [...series.values()], gridOf };
}

/** In the order of time or size, where all have one. Otherwise as they are. All others together come last. */
function inOrder<One extends { value: MetricValue }>(all: One[]): One[] {
  const isRanked = all.every(({ value }) => orderOf(value) !== undefined || isRest(value));
  const rank = ({ value }: One) => (isRanked ? (orderOf(value) ?? 0) : 0);
  return [...all].sort(
    (a, b) => Number(isRest(a.value)) - Number(isRest(b.value)) || rank(a) - rank(b),
  );
}

/**
 * The bars of each group beside each other, all with the same places, also where there is nothing. Where a value belongs to
 * one group alone, as a shop to its region, it has a place only there.
 */
function grouped(all: Pivot['categories']): Pivot['categories'] {
  const heads = new Map<string, { head: string; value: MetricValue }>();
  const parts = new Map<string, { key: string; value: MetricValue; heads: Set<string> }>();
  for (const { key, value, group } of all) {
    const [head] = JSON.parse(key) as [string, string];
    if (!heads.has(head)) heads.set(head, { head, value });
    const part = parts.get(group!.key) ?? { ...group!, heads: new Set() };
    parts.set(part.key, part);
    part.heads.add(head);
  }
  const isNested = heads.size > 1 && [...parts.values()].every((part) => part.heads.size === 1);
  const sorted = inOrder([...parts.values()]);
  return inOrder([...heads.values()]).flatMap(({ head, value }) =>
    sorted
      .filter((part) => !isNested || part.heads.has(head))
      .map(({ key, value: own }) => ({
        key: barKey(head, key),
        value,
        group: { key, value: own },
      })),
  );
}

/** What the settings of a chart call a value: `2026-04` for a month, and otherwise what people read. */
export function settingName(value: MetricValue): string {
  if (typeof value !== 'object' || value === null || !('from' in value)) return nameText(value);
  const { from, to, name } = value;
  const next = new Date(`${to}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  if (from.slice(8) !== '01' || next.getUTCDate() !== 1) return from === to ? from : name;
  if (from.slice(0, 7) === to.slice(0, 7)) return from.slice(0, 7);
  return from.slice(5) === '01-01' && to.slice(5) === '12-31' && from.slice(0, 4) === to.slice(0, 4)
    ? from.slice(0, 4)
    : name;
}

const DAY = /^\d{4}-\d\d-\d\d/;
/** Its place in time, where it has one. A name has none, in whatever order the rows are. */
function orderOf(value: MetricValue): number | undefined {
  const day = (text: string) => Date.parse(`${text.slice(0, 10)}T00:00:00Z`) / 864e5;
  if (typeof value === 'string') return DAY.test(value) ? day(value) : undefined;
  if (typeof value === 'number') return value;
  if (typeof value !== 'object' || value === null) return undefined;
  if ('from' in value) return day(value.from);
  if (isRange(value)) return value.least ?? -Infinity;
  return 'n' in value ? value.n : undefined;
}

const isPeriod = (value: MetricValue): value is Extract<MetricValue, { from: MetricDay }> =>
  typeof value === 'object' && value !== null && 'from' in value;

/** The same, counted so that a month is one more than the month before. Only then can a chart say what rose and dropped. */
function stepOf(value: MetricValue): number | undefined {
  const order = orderOf(value);
  if (!isPeriod(value) || order === undefined) return order;
  const [from, to] = [value.from, value.to].map((day) => new Date(`${day}T00:00:00Z`)) as [
    Date,
    Date,
  ];
  const days = (Number(to) - Number(from)) / 864e5 + 1;
  if (days <= 7) return Math.floor(order / days);
  to.setUTCDate(to.getUTCDate() + 1);
  const month = (day: Date) => day.getUTCFullYear() * 12 + day.getUTCMonth();
  return Math.floor(month(from) / Math.max(1, month(to) - month(from)));
}

/** A number format as Excel writes it, which is what the chart code reads. */
export function excelCode(
  format: MetricFormat | undefined,
  values: readonly number[],
  money = '$',
): string {
  const places = placesForAll(values, format);
  const decimals = places ? `.${'0'.repeat(places)}` : '';
  if (format?.kind === 'percent') return `0${decimals}%`;
  const digits = `#,##0${decimals}`;
  if (format?.kind !== 'currency') return digits;
  return (money === '$' ? '$' : `"${money.replaceAll('"', '')}"`) + digits;
}

const chartValue = (value: MetricValue | undefined): ChartValue =>
  value === undefined || value === null
    ? null
    : typeof value === 'number'
      ? value
      : { error: isError(value) ? value.error : 'no number' };

/** `{ 'value.max': 5 }` as the chart file has it: `{ value: { max: 5 } }`. */
export function nested(settings: Settings): Record<string, unknown> {
  const all: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    const dot = key.indexOf('.');
    // What was cleared in the live document is an empty text.
    if (value === '' || value === null || value === undefined) continue;
    if (dot < 0) all[key] = value;
    else {
      const group = key.slice(0, dot);
      const own = (all[group] ??= {}) as Record<string, unknown>;
      if (typeof own === 'object') own[key.slice(dot + 1)] = value;
    }
  }
  return all;
}

export interface ChartGiven {
  kind: string;
  columns: ChartColumn[];
  /** What the sentence says already, and what the person changed. */
  base: Settings;
  own: Settings;
  money?: string;
  /** Tells two values apart that people read alike, such as two shops of one name in an opened chart. */
  key?: KeyOf;
  /** The last day with data, by the name of each metric that adds up over the days. */
  ends?: Record<string, MetricDay>;
  /** With small charts: the totals of each, by the value that it is for. */
  totals?: MetricAnswer;
  /**
   * The colors of some values of a field, so that each keeps its own when a filter takes others away. One without a color
   * gets the next of the chart code.
   */
  colors?: (field: string, names: string[]) => (string | undefined)[];
}

export interface Charted {
  asked: ChartAsked;
  grid: Grid;
  /** The columns of the answer that a bar is about: that of the categories, and the others that divide them into bars. */
  about: number[];
  /** What a reader has to know about the numbers. */
  notes: Said[];
  /**
   * One small chart for each value of a field. `asked` is the first of them then, and `grid` has
   * the categories of all, one chart after the other: those of a small one begin at its `from`.
   */
  each?: { name: string; asked: ChartAsked; from: number }[];
}

/** So many small charts are drawn. Of more, nobody could compare one with another. */
const MOST_SMALL = 24;

export function chartOf(answer: MetricAnswer, given: ChartGiven): Charted {
  const { columns, base, own, money, key, totals, ends = {}, colors: colorsOf } = given;
  // Bars that stand are the same chart as bars that lie, and the only other kind that a setting turns one into.
  const upright = ['bar', 'column'];
  const other = own.kind ?? base.kind;
  const kind =
    upright.includes(given.kind) && upright.includes(String(other)) ? String(other) : given.kind;
  const { at, categories: bars, series, gridOf: gridOfBars } = pivot(answer, columns, key);
  const every = at.group < 0 ? bars : grouped(bars);
  const placeOf = new Map(bars.map(({ key }, i) => [key, i]));
  const gridOf = (rows?: number[]): Grid => {
    const grid = gridOfBars(rows);
    return every.map(({ key }) => grid[placeOf.get(key) ?? -1] ?? series.map(() => undefined));
  };
  const notes: string[] = [];
  const noted = [...answer.notes];
  if (answer.more > 0)
    notes.unshift(`${answer.more.toLocaleString('en-US')} more are not in this chart.`);

  const isPie = kind === 'pie' || kind === 'doughnut';
  /** Whether a row can count under more than one value of a column, so that its parts are more than the whole. */
  const isShared = (column: number) =>
    column >= 0 &&
    noted.some(
      ({ code, field }) =>
        code === 'overlap' &&
        field?.toLowerCase() === columnField(answer.columns[column]).toLowerCase(),
    );

  /** What people read for a value of a field. */
  const named = (column: number, value: MetricValue) =>
    nameText(value, columns[column]?.format, { ...(money && { money }) });
  /** The two numbers beside a column of a histogram: `$50` and `$100`, or `$500+` alone for all from there on. */
  const edgesOf = (value: MetricValue): [string | null, string | null] | undefined => {
    if (!isRange(value)) return undefined;
    const { least, below } = endsText(value, columns[at.category]?.format, {
      ...(money && { money }),
    });
    return [
      least === undefined || below !== undefined ? (least ?? null) : `${least}+`,
      least === undefined ? `<${below}` : (below ?? null),
    ];
  };

  const isPoints = kind === 'scatter' || kind === 'bubble';
  const metrics = columns.flatMap(({ role }, c) => {
    const isGroup = answer.columns[c] && 'field' in answer.columns[c];
    return isGroup || !answer.columns[c] ? [] : [{ role, c }];
  });
  const roleAt = (role: string) => metrics.find((one) => one.role === role)?.c ?? -1;
  const low = roleAt('low');
  const main = ['value', 'up', 'high'];
  const values = metrics.filter(({ role }) => main.includes(role)).map(({ c }) => c);
  const [target, across, size] = [roleAt('target'), roleAt('across'), roleAt('size')];

  const looksOf = (c: number) => {
    const column = answer.columns[c] as Extract<MetricColumn, { metric: unknown }>;
    const look = columns[c]!;
    const format = look.format ?? column.metric.format;
    const numbers = answer.rows.map((row) => row[c]).filter((one) => typeof one === 'number');
    return {
      name: look.label,
      format: excelCode(format, numbers, money),
      good: look.good ?? column.metric.good,
    };
  };
  const until = metrics
    .flatMap(({ c }) => {
      const column = answer.columns[c]!;
      return 'metric' in column ? (ends[column.metric.name] ?? []) : [];
    })
    .sort()[0];
  const isPartial = (value: MetricValue) =>
    !!until && typeof value === 'object' && value !== null && 'to' in value && value.to > until;

  // Its bar or point is low for no other reason, so nobody should take it for a fall.
  const last = every.filter(({ value }) => isPartial(value)).at(-1);
  if (last && until && !noted.some((note) => note.until === until && dataTo(note)))
    noted.push({
      code: 'part_period',
      metric: '',
      message: `${nameText(last.value)} has data up to ${dayText(until)}.`,
      until,
    });

  /** One chart of these categories. */
  const drawn = (categories: Pivot['categories'], grid: Grid, total?: MetricValue): ChartAsked => {
    const down = (s: number, c: number) =>
      grid.map((cells) => {
        const row = cells[s];
        return chartValue(row === undefined ? null : answer.rows[row]![c]);
      });
    const all = series.flatMap(({ value }, s) =>
      values.map((c): ChartSeries => {
        const { name, format, good } = looksOf(c);
        const isOwn = at.series < 0;
        const called = isOwn ? name : named(at.series, value);
        return {
          name: isOwn ? name : settingName(value),
          text: at.series >= 0 && values.length > 1 ? `${called}, ${name}` : called,
          format,
          ...(good && { good }),
          values: down(s, c),
          ...(low >= 0 && { lows: down(s, low) }),
          ...(target >= 0 && c === values[0] && { targets: down(s, target) }),
          ...(isPoints && across >= 0 && { x: down(s, across) }),
          ...(kind === 'bubble' && size >= 0 && { sizes: down(s, size) }),
        };
      }),
    );
    const data: ChartData = {
      ...(at.category >= 0 && { categoryField: columnField(answer.columns[at.category]) }),
      ...(at.series >= 0 && { seriesField: columnField(answer.columns[at.series]) }),
      categories: categories.map(({ value, group }) => {
        const order = group || isRange(value) ? undefined : stepOf(value);
        const edges = group ? undefined : edgesOf(value);
        const [own, inIt] = [named(at.category, value), group && named(at.group, group.value)];
        return {
          name: settingName(value) + (group ? `, ${settingName(group.value)}` : ''),
          text: own + (group ? `, ${inIt}` : ''),
          ...(group && { group: own, own: inIt }),
          ...(edges && { edges }),
          ...(order !== undefined && { order }),
          ...(!group && isPeriod(value) && { day: value.from }),
          ...(typeof value === 'object' && value !== null && 'rest' in value && { rest: true }),
          ...(isPartial(value) && { partial: true }),
        };
      }),
      series: all,
      names: {
        ...(across >= 0 && { across: looksOf(across).name }),
        ...(isPoints && values[0] !== undefined && { up: looksOf(values[0]).name }),
        ...(size >= 0 && { size: looksOf(size).name }),
        ...(target >= 0 && { target: looksOf(target).name }),
      },
      ...(across >= 0 && { xFormat: looksOf(across).format }),
      ...(size >= 0 && { sizeFormat: looksOf(size).format }),
    };

    if (kind === 'waterfall' && all[0] && categories.length && typeof total === 'number') {
      const steps = all[0].values;
      data.categories.push({ name: 'Total', text: 'Total', total: true });
      steps.push(total);
      const sum = steps.slice(0, -1).reduce<number>((n, one) => n + (Number(one) || 0), 0);
      if (!isShared(at.category) && Math.abs(sum - total) > 1e-6 * Math.max(1, Math.abs(total)))
        notes.unshift('The steps do not add up to the total, since this number is no sum.');
    }

    // The line of a Pareto ends at the whole, so all of it has to be there, and to be a sum.
    const isRunning = (own.running ?? base.running) === 'share';
    const unfit: Settings = {};
    // A sum of parts that share rows would be wrong, so a chart that draws one goes without.
    if (isShared(at.series)) unfit['labels.totals'] = false;
    if (isShared(at.category)) unfit['pie.middle'] = 'none';
    if (isRunning && typeof total === 'number' && all[0]) {
      const sum = all[0].values.reduce<number>((n, one) => n + (Number(one) || 0), 0);
      if (Math.abs(sum - total) > 1e-6 * Math.max(1, Math.abs(total))) {
        unfit.running = 'none';
        notes.unshift(
          'The bars do not add up to the total, so there is no line for the running share.',
        );
      }
    }

    // Dots say nothing until somebody knows what goes across and what goes up.
    const titles: Settings = isPoints
      ? { 'category.title': data.names?.across, 'value.title': data.names?.up }
      : {};
    const colors: Settings = {};
    const addColors = (field: string, all: Pivot['series']) => {
      const named = all.filter(({ value }) => !isRest(value));
      const found =
        colorsOf?.(
          field,
          named.map(({ value }) => nameText(value)),
        ) ?? [];
      named.forEach(({ value }, i) => (colors[`color.${settingName(value)}`] = found[i]));
    };
    if (data.seriesField) addColors(data.seriesField, series);
    if (isPie && data.categoryField) addColors(data.categoryField, categories);

    return {
      kind,
      chart: nested({ ...own, ...unfit }),
      base: nested({ ...colors, ...titles, ...base }),
      data,
    };
  };

  const parts = columns.findIndex(({ role }) => role === 'each');
  const percentages = 'The percentages are of all parts together.';
  const said = () => [
    ...new Set(notes),
    ...saysOf(noted).map((one) =>
      isPie && isShared(at.category) && typeof one !== 'string' && one.short === OVERLAP
        ? { ...one, all: [...one.all, percentages] }
        : one,
    ),
  ];
  const about = [at.category, at.group, parts].filter((column) => column >= 0);
  if (parts < 0) {
    const grid = gridOf();
    const asked = drawn(every, grid, answer.total?.at(-1));
    return { asked, grid, about, notes: said() };
  }

  // The rows of each value, in the order of the field.
  const found = new Map<string, { value: MetricValue; rows: number[] }>();
  answer.rows.forEach((row, r) => {
    const value = row[parts] ?? null;
    const own = key?.(r, parts) ?? keyOf(value);
    if (!found.has(own)) found.set(own, { value, rows: [] });
    found.get(own)!.rows.push(r);
  });
  const sorted = inOrder([...found.values()]);
  if (sorted.length > MOST_SMALL)
    notes.unshift(`These are the first ${MOST_SMALL} of ${sorted.length} small charts.`);
  // Time goes on where one of them has nothing, and names stand only where they have something.
  const inRanges = every.some(({ value }) => isRange(value));
  const isTime = every.every(
    ({ value }) => orderOf(value) !== undefined || isRest(value) || (inRanges && value === null),
  );
  const places = inOrder(every);
  const placeIn = new Map(every.map(({ key }, i) => [key, i]));
  const grid: Grid = [];
  const all = sorted.slice(0, MOST_SMALL).map(({ value, rows }) => {
    const small = gridOf(rows);
    const own = places.flatMap((one) => {
      const cells = small[placeIn.get(one.key)!]!;
      return isTime || cells.some((row) => row !== undefined) ? [{ one, cells }] : [];
    });
    const from = grid.length;
    grid.push(...own.map(({ cells }) => cells));
    const row = totals?.rows.find(([one]) => keyOf(one ?? null) === keyOf(value));
    const asked = drawn(
      own.map(({ one }) => one),
      own.map(({ cells }) => cells),
      row?.at(-1),
    );
    asked.data.eachField = columnField(answer.columns[parts]);
    return { name: named(parts, value), asked, from };
  });
  return {
    asked: all[0]!.asked,
    grid,
    about,
    notes: said(),
    each: all,
  };
}

const isRest = (value: MetricValue) =>
  typeof value === 'object' && value !== null && 'rest' in value;

const columnField = (column: MetricColumn | undefined): string =>
  column && 'field' in column ? column.field.name : '';

/** An answer by two fields as a table: a row for each value of the first, and a column for each of the second. */
export function crossed(
  answer: MetricAnswer,
  columns: ChartColumn[],
  /** The same for all rows together, by the second field. */
  totals?: MetricAnswer,
  key?: KeyOf,
): { answer: MetricAnswer; looks: ColumnLook[]; grid: Grid } {
  const { at, categories, series, gridOf } = pivot(answer, columns, key);
  const grid = gridOf();
  const c = columns.findIndex(({ role }) => role === 'value');
  const metric = answer.columns[c] as Extract<MetricColumn, { metric: unknown }>;
  // In the order of the field: where one row has no value for the first month, that month is not the last one.
  const sorted = inOrder(series.map((one, i) => ({ ...one, i })));
  const { good } = columns[c]!;
  // One way of writing for the whole table, so that its columns can be compared.
  const numbers = answer.rows.map((row) => row[c]).filter((one) => typeof one === 'number');
  const format = columns[c]!.format ??
    metric.metric.format ?? { kind: 'number' as const, places: placesForAll(numbers) };
  const own = sorted;
  const cells = grid.map((row) => sorted.map(({ i }) => row[i]));
  return {
    answer: {
      columns: [
        answer.columns[at.category]!,
        ...own.map(({ key }) => ({
          metric: { ...metric.metric, name: `${metric.metric.name} ${key}` },
        })),
      ],
      rows: categories.map(({ value }, r) => [
        value,
        ...cells[r]!.map((row) => (row === undefined ? null : (answer.rows[row]![c] ?? null))),
      ]),
      ...(totals && {
        total: own.map(({ value }) => {
          const row = totals.rows.find(([one]) => keyOf(one ?? null) === keyOf(value));
          return row?.[1] ?? null;
        }),
      }),
      more: answer.more,
      notes: answer.notes,
    },
    looks: [
      // With the format of its ranges.
      { label: columns[at.category]!.label, format: columns[at.category]!.format },
      ...own.map(({ value }) => ({
        label: nameText(value, columns[at.series]!.format),
        format,
        ...(good && { good }),
      })),
    ],
    grid: cells,
  };
}
