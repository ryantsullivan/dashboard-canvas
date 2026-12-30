// What clicks need to know about a page: the questions of its widgets, and how fields hang together.
import {
  MetricsError,
  type MetricField,
  type MetricFilter,
  type MetricQuestion,
  type MetricValue,
  type PageMetrics,
} from '@canvas/design/metrics';
import { click, fitting, type Clicks, type Opened } from './clicks.ts';
import { filtersOf, type Filters, type Same } from './filters.ts';
import {
  fieldKey,
  finer,
  levelKey,
  levelOf,
  timeOf,
  trailOf,
  type Level,
  type Mark,
  type Part,
} from './mark.ts';

export interface Asker {
  id: string;
  question: MetricQuestion;
  /** It does not follow what is picked on others, nor any filter. */
  ignores?: boolean;
  /** Fields that it does not follow, wherever they are picked, and `CLICKS` for all that is picked on other widgets. */
  leaves?: string[];
}

/** Stands among the fields that a widget leaves out for what is picked on others. Filters go on counting. */
export const CLICKS = 'clicks';

/** What the model says about its fields. */
export interface Ties {
  /** From broad to fine, such as `['Shops[Region]', 'Shops[Shop]']`. Dates need none. */
  levels?: MetricField[][];
  /** Links of one field each, from the many rows to the one. Both ends write a value alike. */
  links?: [MetricField, MetricField][];
  /** The date that each table goes by. */
  dates?: MetricField[];
}

/**
 * The ties, from the JSON of the model file (`ModelView`) and the date of each table (`metrics.dates()`). A table can
 * go by the date of another one, which says nothing about that other table.
 *
 * What is picked is looked for word by word at the other end of a link. The calendar says Monday where a file can say
 * Mon, so a link of a part of it is none here, and neither is one that `isAlike` denies.
 */
export const tiesOf = (
  model: {
    levels: MetricField[][];
    links: { from: MetricField[]; to: MetricField[]; both?: boolean }[];
  },
  dates: Record<string, MetricField>,
  isAlike: (from: MetricField, to: MetricField) => boolean = () => true,
): Ties => ({
  levels: model.levels,
  links: model.links.flatMap(({ from, to, both }): [MetricField, MetricField][] =>
    // Where a row can match several, the two ends are not one and the same thing.
    !both &&
    from.length === 1 &&
    to.length === 1 &&
    !fieldKey(from[0]!).startsWith('calendar[') &&
    isAlike(from[0]!, to[0]!)
      ? [[from[0]!, to[0]!]]
      : [],
  ),
  dates: Object.entries(dates).flatMap(([table, field]) =>
    fieldKey(field).startsWith(`${table.toLowerCase()}[`) ? [field] : [],
  ),
});

export type Metrics = Pick<PageMetrics, 'ask' | 'describe'>;

const WEEKDAYS = 'monday tuesday wednesday thursday friday saturday sunday'.split(' ');
const MONTHS =
  'january february march april may june july august september october november december'.split(
    ' ',
  );

/**
 * Whether the two ends of a link write weekdays and months alike. The metrics engine matches `Mon` with `Monday`, and
 * a filter does not. Only the end with one row for each value is always looked at, which is the short one.
 */
export function isWrittenAlike(
  metrics: Pick<PageMetrics, 'ask'>,
  from: MetricField,
  to: MetricField,
): boolean {
  /** How each weekday or month is written, or nothing when there is something else too. */
  const writtenIn = (field: MetricField): Map<string, Set<string>> | undefined => {
    const rows = `COUNT(${field.slice(0, field.lastIndexOf('['))})`;
    const question = { metrics: [{ name: 'rows_of_it', is: rows }], by: [field], limit: 40 };
    const values = metrics.ask(question).rows.flatMap(([value]) => value ?? []);
    for (const names of [WEEKDAYS, MONTHS]) {
      const found = new Map<string, Set<string>>();
      const isName = values.every((value) => {
        const text = String(value);
        const own = text.trim().replace(/\.$/, '').toLowerCase();
        const name = own.length > 2 && names.find((one) => one.startsWith(own));
        if (name) found.set(name, (found.get(name) ?? new Set()).add(text));
        return !!name;
      });
      if (isName && found.size) return found;
    }
    return undefined;
  };
  try {
    const there = writtenIn(to);
    const here = there && writtenIn(from);
    if (!there || !here) return true;
    return [...here].every(
      ([name, texts]) => new Set([...texts, ...(there.get(name) ?? [])]).size === 1,
    );
  } catch (error) {
    // The link does not hold, and the engine says so.
    if (error instanceof MetricsError && !error.fatal) return true;
    throw error;
  }
}

/** What a filter on the page holds. It belongs to no chart, and every widget that can follows it. */
export interface Chosen {
  /** The filter, by the name that a widget gives when it cannot follow it. */
  widget: string;
  /** The fields that it narrows. */
  levels: Level[];
  /** Undefined where the widget has no way to the field. */
  filters: (reaches: (field: MetricField) => boolean, same: Same) => Filters | undefined;
}

/** Any of these values. */
export const chosenValues = (widget: string, level: Level, values: MetricValue[]): Chosen => ({
  ...{ widget, levels: [level] },
  filters: (reaches, same) =>
    filtersOf(
      values.map((value) => [{ level, value }]),
      reaches,
      same,
    ),
});

/** What was picked on the widgets of another page. */
export const chosenMarks = (widget: string, marks: Mark[]): Chosen => ({
  ...{
    widget,
    levels: marks
      .flat()
      .flatMap(trailOf)
      .map(({ level }) => level),
  },
  filters: (reaches, same) => filtersOf(marks, reaches, same),
});

/** A condition on one field, in the language of the metrics. */
export const chosenBy = (widget: string, field: MetricField, filter: MetricFilter): Chosen => ({
  ...{ widget, levels: [{ field }] },
  filters: (reaches) => (reaches(field) ? { filters: [filter], isMixed: false } : undefined),
});

export interface Page {
  widgets: Asker[];
  /** What the filters of the page hold. */
  chosen?: Chosen[];
  ties: Ties;
  metrics: Metrics;
  /** Whether all that a widget shows can be filtered and divided by a field. */
  reaches: (widget: Asker, field: MetricField) => boolean;
}

export function pageOf(widgets: Asker[], ties: Ties, metrics: Metrics): Page {
  const known = new Map<string, Set<string>>();
  const fieldsOf = (metric: MetricQuestion['metrics'][number]) => {
    // A name that no model has, since a line needs one.
    const line = typeof metric === 'string' ? metric : `asked_by_this_widget = ${metric.is}`;
    let fields = known.get(line);
    if (!fields) {
      try {
        fields = new Set(metrics.describe(line).fields.map(fieldKey));
      } catch {
        // The question itself says what is wrong with it.
        fields = new Set();
      }
      known.set(line, fields);
    }
    return fields;
  };
  return {
    widgets,
    ties,
    metrics,
    reaches: ({ question }, field) =>
      question.metrics.every((metric) => fieldsOf(metric).has(fieldKey(field))),
  };
}

export const levelsOf = (question: MetricQuestion): Level[] => (question.by ?? []).map(levelOf);

/** The clicks that still fit the page. */
export const fit = (page: Page, clicks: Clicks): Clicks =>
  fitting(clicks, (id, level) => {
    const widget = page.widgets.find((one) => one.id === id);
    return !!widget && levelsOf(widget.question).some((one) => levelKey(one) === levelKey(level));
  });

/** What a part opens into, or nothing at the lowest level. The rest of a top five opens into what is in it. */
export function below(page: Page, widget: Asker, part: Part): Level | undefined {
  if (part.except) return part.level;
  if (part.level.ranges !== undefined) return undefined;
  if (part.value === null && timeOf(part.level)) return undefined;
  const shown = new Set([
    ...levelsOf(widget.question).map(levelKey),
    ...trailOf(part).map((one) => levelKey(one.level)),
  ]);
  const isNew = (level: Level) => !shown.has(levelKey(level));
  if (timeOf(part.level)) {
    let level = finer(part.level);
    while (level && !isNew(level)) level = finer(level);
    return level;
  }
  const key = fieldKey(part.level.field);
  for (const levels of page.ties.levels ?? []) {
    const at = levels.findIndex((field) => fieldKey(field) === key);
    if (at < 0) continue;
    const field = levels
      .slice(at + 1)
      .find((one) => isNew({ field: one }) && page.reaches(widget, one));
    if (field) return { field };
  }
  return undefined;
}

/**
 * What a second click on a mark opens. A chart divided by two fields opens the first that has a level below, and as
 * long as one is open, only that one opens further.
 */
export function opens(
  page: Page,
  widget: Asker,
  mark: Mark,
  open?: Opened,
): { part: Part; into: Level } | undefined {
  const root = open && levelKey(trailOf(open.part)[0]!.level);
  for (const part of mark) {
    if (root && levelKey(trailOf(part)[0]!.level) !== root) continue;
    const into = below(page, widget, part);
    if (into) return { part, into };
  }
  return undefined;
}

/** A click on a mark of a widget. See `click`. */
export function clickOn(page: Page, clicks: Clicks, id: string, mark: Mark, add = false): Clicks {
  const widget = page.widgets.find((one) => one.id === id);
  if (!widget) return clicks;
  return click(fit(page, clicks), id, mark, (one, open) => opens(page, widget, one, open), add);
}

/** The fields that a value can also be looked for in: the same date by the calendar, and the other ends of links. */
export function sameAs({ links = [], dates = [] }: Ties): (level: Level) => Level[] {
  const isDate = new Set(dates.map(fieldKey));
  return (level) => {
    const key = fieldKey(level.field);
    if (isDate.has(key)) {
      const unit = level.each ?? 'day';
      const name = unit === 'day' ? 'Date' : unit[0]!.toUpperCase() + unit.slice(1);
      return [level, { field: `Calendar[${name}]` }];
    }
    if (level.each) return [level];
    const found = new Map([[key, level.field]]);
    for (const one of found.keys())
      for (const [many, single] of links) {
        const [a, b] = [fieldKey(many), fieldKey(single)];
        if (a === one && !found.has(b)) found.set(b, single);
        if (b === one && !found.has(a)) found.set(a, many);
      }
    // The table that a link leads to can lack a value that the others have, so it comes last.
    const ends = new Set(links.map(([, single]) => fieldKey(single)));
    const [own, ...others] = [...found];
    const late = ([one]: [string, string]) => (ends.has(one) ? 1 : 0);
    return [own!, ...others.sort((a, b) => late(a) - late(b))].map(([, field]) => ({ field }));
  };
}

/** Whether a widget leaves out what is picked in these fields. The same date or shop in another table is the same field. */
export function leavesOut(widget: Asker, levels: Level[], ties: Ties): boolean {
  if (widget.ignores) return true;
  if (!widget.leaves?.length) return false;
  const same = sameAs(ties);
  const names = (level: Level) => same(level).map(({ field }) => fieldKey(field));
  const left = new Set(widget.leaves.flatMap((field) => names({ field })));
  return levels.some((level) => names(level).some((name) => left.has(name)));
}

/** The same answers without asking twice. Make a new one when the model or a table changes. */
export function remembering(metrics: Metrics, most = 300): Metrics {
  const keep = <Q, A>(ask: (question: Q) => A) => {
    const known = new Map<string, A>();
    return (question: Q): A => {
      const key = JSON.stringify(question);
      let answer = known.get(key);
      if (answer === undefined) answer = ask(question);
      known.delete(key);
      known.set(key, answer);
      if (known.size > most) known.delete(known.keys().next().value!);
      return answer;
    };
  };
  return { ask: keep(metrics.ask), describe: keep(metrics.describe) };
}
