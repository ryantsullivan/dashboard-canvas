// What every widget of a page shows after some clicks: its numbers, what is picked in it, and what it cannot follow.
import {
  MetricsError,
  type MetricAnswer,
  type MetricBehind,
  type MetricColumn,
  type MetricFilter,
  type MetricProblem,
  type MetricQuestion,
  type MetricValue,
} from '@canvas/design/metrics';
import { openedOf, type Clicks, type Opened, type Picked } from './clicks.ts';
import { filterOnly, filtersOf } from './filters.ts';
import {
  fieldKey,
  groupOf,
  isIn,
  isWithin,
  levelKey,
  needed,
  partKey,
  saysAlready,
  textOf,
  trailOf,
  valueKey,
  type Level,
  type Mark,
  type Part,
} from './mark.ts';
import { CLICKS, fit, leavesOut, levelsOf, sameAs, type Asker, type Page } from './page.ts';

/** Up to this many parts show in the place of the bar that was opened. More take the whole chart. */
export const IN_PLACE = 8;

export interface ShownRow {
  /** As the columns say. In an opened bar the value is of a lower level than the column. */
  values: MetricValue[];
  /** What a click on it picks. Empty when the widget is divided by nothing. */
  mark: Mark;
  /** `plain` while nothing in this widget is picked. */
  look: 'plain' | 'picked' | 'faded';
}

/** Why a widget does not follow something that is picked elsewhere. */
export type Loose = {
  /** Where it is picked. */
  widget: string;
  why: 'ignores' | 'no_link' | 'mixed';
};

export interface Shown {
  columns: MetricColumn[];
  rows: ShownRow[];
  total?: MetricValue[];
  more: number;
  notes: MetricAnswer['notes'];
  /** The opened bars, from the outside in. `alone`: the widget shows only what is in it. */
  path: { part: Part; text: string; alone: boolean }[];
  /** All filters that the numbers have. */
  where: MetricFilter[];
  /** While one of these is there, the widget has a small mark. */
  loose: Loose[];
  /** There are no numbers, and this is why. */
  problem?: MetricProblem;
}

/** One filter at the top of the page. */
export interface Chip {
  widget: string;
  mark: Mark;
  text: string;
}

export const chipsOf = (page: Page, clicks: Clicks): Chip[] =>
  fit(page, clicks).now.flatMap(({ widget, marks }) =>
    marks.map((mark) => ({
      widget,
      mark,
      text: mark.map((part) => textOf(part.value)).join(', '),
    })),
  );

export function show(page: Page, clicks: Clicks): Map<string, Shown> {
  const { now } = fit(page, clicks);
  return new Map(page.widgets.map((widget) => [widget.id, numbersOf(page, widget, now)]));
}

/** The same for one widget, for a page that shows them one after the other. It can be one that is not in `page`. */
export const showOne = (page: Page, widget: Asker, clicks: Clicks): Shown =>
  numbersOf(page, widget, fit(page, clicks).now);

function numbersOf(page: Page, widget: Asker, now: Picked[]): Shown {
  const own = now.find((one) => one.widget === widget.id);
  const others = now.filter((one) => one !== own);
  const loose: Loose[] = [];
  let follows: { from: string; filters: MetricFilter[]; isMixed: boolean }[] = [];
  const reaches = (field: string) => page.reaches(widget, field);
  const same = sameAs(page.ties);
  const held = [
    ...(page.chosen ?? []).map((one) => ({
      ...one,
      isLeft: leavesOut(widget, one.levels, page.ties),
    })),
    ...others.map(({ widget: from, marks }) => ({
      widget: from,
      isLeft:
        !!widget.leaves?.includes(CLICKS) ||
        leavesOut(
          widget,
          marks
            .flat()
            .flatMap(trailOf)
            .map(({ level }) => level),
          page.ties,
        ),
      filters: () => filtersOf(marks, reaches, same),
    })),
  ];
  for (const { widget: from, filters, isLeft } of held) {
    const found = isLeft ? undefined : filters(reaches, same);
    if (found) follows.push({ from, ...found });
    else loose.push({ widget: from, why: isLeft ? 'ignores' : 'no_link' });
  }
  for (;;) {
    const where = [...(widget.question.where ?? []), ...follows.flatMap(({ filters }) => filters)];
    try {
      return { ...numbers(page, widget.question, where, own), where, loose };
    } catch (error) {
      if (!(error instanceof MetricsError) || error.fatal) throw error;
      // A metric of an earlier time takes no filter that is about dates and shops at once.
      const mixed = follows.filter((one) => one.isMixed);
      if (!mixed.length)
        return {
          columns: [],
          rows: [],
          more: 0,
          notes: [],
          path: [],
          where,
          loose,
          problem: error.problem,
        };
      loose.push(...mixed.map(({ from }): Loose => ({ widget: from, why: 'mixed' })));
      follows = follows.filter((one) => !one.isMixed);
    }
  }
}

interface Row {
  values: MetricValue[];
  parts: Part[];
}

type Numbers = Omit<Shown, 'where' | 'loose' | 'problem'>;

function numbers(
  page: Page,
  question: MetricQuestion,
  where: MetricFilter[],
  own: Picked | undefined,
): Numbers {
  const { ask } = page.metrics;
  const levels = levelsOf(question);
  const base = { ...question, where };
  const first = ask(base);
  const except = exceptOf(page, base, first);
  let columns = first.columns;
  let { total, more } = first;
  const notes = new Map(first.notes.map((note) => [JSON.stringify(note), note]));
  let rows: Row[] = first.rows.map((values) => ({
    values,
    parts: levels.map((level, i) => ({
      level,
      value: values[i]!,
      ...(isRest(values[i]!) && { except }),
    })),
  }));

  const path: Numbers['path'] = [];
  for (const opened of openedOf(own)) {
    const at = levels.findIndex(
      (level) => levelKey(level) === levelKey(trailOf(opened.part)[0]!.level),
    );
    const inside = inner(page, question, where, opened, at, except);
    const { part } = opened;
    path.push({ part, text: textOf(part.value), alone: inside.alone });
    for (const note of inside.answer.notes) notes.set(JSON.stringify(note), note);
    if (inside.alone) {
      rows = inside.rows;
      columns = columns.map((column, i) => (i === at ? inside.column : column));
      more = inside.answer.more;
      if (question.total) total = totalOf(page, base, part, except);
      continue;
    }
    const key = partKey(part);
    const beside = ({ parts }: Row) =>
      parts.flatMap(({ value }, i) => (i === at ? [] : [valueKey(value)])).join();
    const kids = new Map<string, Row[]>();
    for (const row of inside.rows) kids.set(beside(row), [...(kids.get(beside(row)) ?? []), row]);
    // The rest of a top five can have changed since it was opened. It is still the rest.
    const isIt = (one: Part) =>
      partKey(one) === key || (!!part.except && !one.under && isRest(one.value));
    rows = rows.flatMap((row) => (isIt(row.parts[at]!) ? (kids.get(beside(row)) ?? []) : [row]));
  }

  return {
    columns,
    rows: rows.map(({ values, parts }) => ({ values, mark: parts, look: lookOf(parts, own) })),
    ...(total && { total }),
    more,
    notes: [...notes.values()],
    path,
  };
}

function lookOf(mark: Mark, own: Picked | undefined): ShownRow['look'] {
  if (!own) return 'plain';
  return own.marks.some((one) => isIn(mark, one)) ? 'picked' : 'faded';
}

const isRest = (value: MetricValue): boolean =>
  value !== null && typeof value === 'object' && 'rest' in value;

/** The values that a top five shows by name. */
function exceptOf(page: Page, question: MetricQuestion, answer: MetricAnswer): MetricValue[] {
  const { top } = question;
  if (!top?.rest) return [];
  const isTop = (level: Level) => fieldKey(level.field) === fieldKey(top.field);
  const levels = levelsOf(question);
  let at = levels.findIndex(isTop);
  let { rows } = answer;
  if (answer.more > 0 && at >= 0) {
    // Some of them can be in the rows that were left out.
    const { metrics, where, as_of } = question;
    rows = page.metrics.ask({ metrics, where, as_of, top, by: [groupOf(levels[at]!)] }).rows;
    at = 0;
  }
  const values = rows.map((row) => row[at]!).filter((value) => !isRest(value));
  return [...new Map(values.map((value) => [valueKey(value), value])).values()];
}

/**
 * What is in an opened bar. The finer level is asked for everything and the bar's own rows are taken out of it, so
 * that a share of the total or a place in a top five is the same as that of the bars beside it.
 */
function inner(
  page: Page,
  question: MetricQuestion,
  where: MetricFilter[],
  { part, into }: Opened,
  at: number,
  except: MetricValue[],
): { rows: Row[]; alone: boolean; answer: MetricAnswer; column: MetricColumn } {
  const levels = levelsOf(question);
  const root = levels[at]!;
  // The rest is what it is now.
  const trail = trailOf(part).map((one) => (one.except ? { ...one, except } : one));
  const named = needed(trail, into);
  const said = trail.filter((one) => !named.includes(one) && saysAlready(into, one));
  const { limit: _limit, total: _total, top, order, ...others } = question;
  const width = named.length + 1;
  const deeper: MetricQuestion = {
    ...others,
    by: levels.flatMap((level, i) =>
      i === at ? [...named.map((one) => one.level), into].map(groupOf) : [groupOf(level)],
    ),
    ...(top && fieldKey(top.field) !== fieldKey(root.field) && { top }),
    ...(order && {
      order: order.map((one) =>
        fieldKey(one.by) === fieldKey(root.field) ? { ...one, by: into.field } : one,
      ),
    }),
  };
  const isInside = (row: MetricValue[]) =>
    named.every((one, i) => valueKey(row[at + i]!) === valueKey(one.value)) &&
    said.every((one) => isWithin(row[at + named.length]!, one));

  const { ask } = page.metrics;
  let answer = ask({ ...deeper, where });
  let alone = true;
  if (answer.more > 0) {
    // Too much to look through. By itself, since a share of the total is now one of this bar.
    answer = ask({ ...deeper, where: [...where, ...filterOnly([[trail.at(-1)!]])] });
  } else {
    // Counted without what is picked elsewhere, so that a click there never changes how this chart looks.
    const all =
      where.length === (question.where ?? []).length
        ? answer
        : ask({ ...deeper, where: question.where });
    const parts = all.rows.filter(isInside).map((row) => valueKey(row[at + named.length]!));
    alone = all.more > 0 || new Set(parts).size > IN_PLACE;
  }

  // With the same field at two levels, an order by it is about the upper one.
  const isTurned =
    named.some((one) => fieldKey(one.level.field) === fieldKey(into.field)) &&
    order?.[0]?.down === true &&
    fieldKey(order[0].by) === fieldKey(root.field);
  const own = answer.rows.filter(isInside);
  const startOf = (row: MetricValue[]) => {
    const value = row[at + named.length]!;
    return value !== null && typeof value === 'object' && 'from' in value ? value.from : `${value}`;
  };
  if (isTurned)
    own.sort((a, b) => (startOf(a) < startOf(b) ? 1 : startOf(a) > startOf(b) ? -1 : 0));
  const rest = exceptOf(page, { ...deeper, where }, answer);
  const rows = own.map((row) => {
    const values = row.toSpliced(at, named.length);
    const parts = levels.map((level, i): Part => {
      const value = values[i]!;
      if (i === at) return { level: into, value, under: part };
      return { level, value, ...(isRest(value) && { except: rest }) };
    });
    return { values, parts };
  });
  return { rows, alone, answer, column: answer.columns[at + width - 1]! };
}

/** The total of a chart that shows only what is in one bar: the number of that bar. */
function totalOf(
  page: Page,
  { metrics, where, as_of, top }: MetricQuestion,
  part: Part,
  except: MetricValue[],
): MetricValue[] {
  const { ask } = page.metrics;
  const blank = metrics.map(() => null);
  const by = (levels: Level[]) => levels.map(groupOf);
  if (part.except) {
    const { rows } = ask({ metrics, where, as_of, top, by: by([part.level]) });
    return rows.find((row) => isRest(row[0]!))?.slice(1) ?? blank;
  }
  const above = trailOf(part)
    .slice(0, -1)
    .map((one) => (one.except ? { ...one, except } : one));
  const named = [...needed(above, part.level), part];
  const question = { metrics, where, as_of, by: by(named.map((one) => one.level)) };
  const all = ask(question);
  // As in `inner`, by itself when there is too much to look through.
  const { rows } = all.more
    ? ask({ ...question, where: [...(where ?? []), ...filterOnly([[part]])] })
    : all;
  const own = rows.find((row) =>
    named.every((one, i) => valueKey(row[i]!) === valueKey(one.value)),
  );
  return own?.slice(named.length) ?? blank;
}

/** The rows of the tables behind one number of a widget. */
export function behind(
  question: MetricQuestion,
  shown: Shown,
  mark: Mark,
  metric = 0,
): MetricBehind {
  return {
    metric: question.metrics[metric]!,
    where: [...shown.where, ...(mark.length ? filterOnly([mark]) : [])],
  };
}
