// Names and looks that a metric gets by itself, so that nobody has to type or set them. They follow the menus until
// somebody chooses another one.
import type { MetricKind, MetricTable } from '@canvas/design/metrics';
import type { Doubt } from './doubts.ts';
import {
  isPerEach,
  joinField,
  partsOf,
  same,
  splitField,
  stepsOf,
  togetherOf,
  type Expr,
  type Format,
  type Metric,
  type Whole,
} from './formula.ts';
import type { Input } from '@dashboard-canvas/widgets';
import { earlierText, sortOfKind, upper, whatName, windowText, type Sort } from './words.ts';

/** A table as the menus need it. A `MetricTable` is one. */
export interface TableShape {
  name: string;
  columns: (Pick<MetricTable['columns'][number], 'name' | 'kind'> & {
    /** Its texts can mean two things, and nobody has said which. */
    doubt?: Doubt;
    /** The model works it out from others. */
    isWorkedOut?: boolean;
  })[];
}

/** What the names and looks go by. */
export interface Known {
  metrics: Metric[];
  tables: TableShape[];
  /** The numbers that readers move. */
  inputs?: Input[];
}

export const CALENDAR = 'Calendar';
const CALENDAR_SORTS: Record<string, Sort> = {
  Date: 'date',
  Week: 'date',
  Month: 'date',
  Quarter: 'date',
  Year: 'number',
};

const alike = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function kindOf(field: string, tables: TableShape[]): MetricKind | null {
  const own = splitField(field);
  const table = tables.find((t) => alike(t.name, own.table));
  return table?.columns.find((c) => alike(c.name, own.field))?.kind ?? null;
}

export function sortOfField(field: string, tables: TableShape[]): Sort {
  const own = splitField(field);
  if (alike(own.table, CALENDAR)) return CALENDAR_SORTS[own.field] ?? 'text';
  const kind = kindOf(field, tables);
  return kind ? sortOfKind(kind) : 'text';
}

export const metricOf = (name: string, metrics: Metric[]): Metric | undefined =>
  metrics.find((one) => alike(one.name, name));

/** The metric or the input of a name. A formula names both alike. */
export const namedOf = (
  name: string,
  { metrics, inputs = [] }: Known,
): Pick<Metric, 'name' | 'label' | 'format'> | undefined =>
  metricOf(name, metrics) ?? inputs.find((one) => alike(one.name, name));

/** What a formula gives. Most give a number. */
export function sortOf(x: Expr, known: Known): Sort {
  const { base, steps } = stepsOf(x);
  // Two dates apart are days.
  if (steps.some(({ do: one }) => ['sum', 'share_of', 'hour', 'seconds'].includes(one)))
    return 'number';
  if (steps.some((step) => step.do === 'day')) return 'date';
  if ('field' in base) return sortOfField(base.field, known.tables);
  if ('text' in base) return 'text';
  if ('date' in base || 'month' in base) return 'date';
  if ('bool' in base) return 'bool';
  if ('name' in base) {
    const metric = metricOf(base.name, known.metrics);
    return metric && !same(metric.is, x) ? sortOf(metric.is, known) : 'number';
  }
  if ('aggregate' in base) {
    const { what, of } = base.aggregate;
    return what === 'min' || what === 'max' ? sortOf(of, known) : 'number';
  }
  if ('call' in base && base.call[1][1]) return sortOf(base.call[1][1], known);
  if ('number' in base || 'call' in base || 'hole' in base) return 'number';
  return 'bool';
}

export function metricLabel(metric: Pick<Metric, 'name' | 'label'>): string {
  return metric.label ?? upper(metric.name.replace(/_/g, ' ').trim());
}

const lower = (text: string) =>
  // An abbreviation such as VAT stays as it is.
  /^\p{Lu}(?!\p{Lu})/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

const SIGNS = { '+': '+', '-': '−', '*': '×', '/': '/' };

const wholeText = (whole: Whole): string =>
  whole === 'total'
    ? 'the total'
    : `all ${whole.all.map((one) => ('table' in one ? one.table : splitField(one.field).field)).join(', ')}`;

/** What a condition picks, in as few words as say it: `North, East`. */
export function pickedText(x: Expr): string {
  const group = togetherOf(x);
  if (group) return group.items.map(pickedText).join(', ');
  const { left, how, not, right } = partsOf(x);
  const values = right.map(valueWords);
  const name = 'field' in left ? splitField(left.field).field : labelOf(left, EMPTY);
  if (how === 'is' && !not)
    return 'number' in (right[0] ?? {}) ? `${name} ${values.join(', ')}` : values.join(', ');
  if (how === 'is') return `not ${values.join(', ')}`;
  if (how === 'between') return `${not ? 'not ' : ''}${name} ${values.join(' to ')}`;
  if (how === 'yes') return `${not ? 'not ' : ''}${lower(name)}`;
  if (how === 'blank') return `${name} ${not ? 'filled' : 'blank'}`;
  const [day] = right;
  if (day && ('date' in day || 'month' in day)) {
    const when = { '<': 'before', '<=': 'up to', '>': 'after', '>=': 'from' }[how as string];
    if (when) return `${name === 'Date' ? '' : `${name} `}${when} ${values[0]}`;
  }
  const sign = how === 'contains' ? 'with' : how === 'starts' ? 'from' : how;
  return `${not ? 'not ' : ''}${name} ${sign} ${values.join(' ')}`;
}

const EMPTY: Known = { metrics: [], tables: [] };

function valueWords(x: Expr): string {
  if ('number' in x) return x.number;
  if ('text' in x) return x.text;
  if ('bool' in x) return x.bool ? 'yes' : 'no';
  if ('date' in x) return x.date;
  if ('month' in x) return x.month.slice(0, 7);
  return labelOf(x, EMPTY);
}

/** A name for a formula in a person's words, such as `Revenue last year`. */
export function labelOf(x: Expr, known: Known): string {
  const { base, steps } = stepsOf(x);
  let text = baseLabel(base, known);
  for (const step of steps) {
    if (step.do === 'sum') {
      const other = labelOf(step.by, known);
      const deep = stepsOf(step.by).steps.some((one) => one.do === 'sum');
      text += ` ${SIGNS[step.op]} ${deep ? `(${lower(other)})` : lower(other)}`;
    } else if (step.do === 'where') text += `, ${pickedText(step.is)}`;
    else if (step.do === 'at')
      text +=
        step !== steps[0] || step.when === 'previous' || step.when.ago.n > 1
          ? `, ${earlierText(step.when)}`
          : ` ${earlierText(step.when)}`;
    else if (step.do === 'over') text += `, ${windowText(step.window)}`;
    else if (step.do === 'open_until') text += ', still open';
    else if (step.do === 'reaching') text += ', at least that far';
    else if (step.do === 'of') text += `, ${wholeText(step.whole)}`;
    else if (step.do === 'share_of') text = `Share of ${lower(text)}`;
    else if (step.do === 'growth') text = `Growth of ${lower(text)}`;
    else if (step.do === 'difference') text = `Change of ${lower(text)}`;
    else if (step.do === 'hour') text = `Hour of ${lower(text)}`;
    else if (step.do === 'day') text = `Day of ${lower(text)}`;
    else if (step.do === 'seconds')
      text = `Seconds ${step.to ? `from ${lower(text)} to ${lower(labelOf(step.to, known))}` : `of ${lower(text)}`}`;
  }
  return text;
}

function baseLabel(base: Expr, known: Known): string {
  if ('name' in base) {
    const metric = namedOf(base.name, known);
    return metricLabel(metric ?? { name: base.name });
  }
  if ('field' in base) return splitField(base.field).field;
  if ('aggregate' in base) {
    const { what, of, where } = base.aggregate;
    const isEach = isPerEach(base.aggregate);
    const own = 'name' in of && !isEach ? of.name : labelOf(of, known);
    const each = (base.aggregate.by ?? []).map((one) => lower(splitField(one).field)).join(' and ');
    const name = isEach
      ? what === 'count'
        ? `Count of ${each}`
        : `${whatName(what, sortOf(of, known))} ${lower(own)} per ${each}`
      : what === 'sum' || (what === 'count' && 'name' in of)
        ? own
        : what === 'countunique'
          ? `Unique ${lower(own)}`
          : `${whatName(what, sortOf(of, known))} ${lower(own)}`;
    return where ? `${name}, ${pickedText(where)}` : name;
  }
  if ('call' in base) return labelOf(base.call[1][1]!, known);
  if ('hole' in base) return 'New metric';
  if (togetherOf(base) || partsOf(base).right.length) return upper(pickedText(base));
  return valueWords(base);
}

/** How a number is best shown, from what it is made of. Undefined is a plain number. */
export function formatOf(x: Expr, known: Known): Format | undefined {
  const { base, steps } = stepsOf(x);
  let format = baseFormat(base, known);
  for (const step of steps) {
    if (step.do === 'growth' || step.do === 'share_of') format = { kind: 'percent' };
    else if (step.do === 'sum' && step.op === '/' && !('number' in step.by)) {
      const under = formatOf(step.by, known);
      const isMoney = format?.kind === 'currency';
      if (isMoney === (under?.kind === 'currency'))
        format = isMoney ? { kind: 'percent' } : { kind: 'number', places: 2 };
      else format = { kind: isMoney ? 'currency' : 'number', places: 2 };
    } else if (step.do === 'sum' && step.op === '*' && 'number' in base)
      format = formatOf(step.by, known);
  }
  return format;
}

function baseFormat(base: Expr, known: Known): Format | undefined {
  if ('name' in base) return namedOf(base.name, known)?.format;
  if ('call' in base) return formatOf(base.call[1][1]!, known);
  if (!('aggregate' in base) || base.aggregate.what.startsWith('count')) return undefined;
  // Another metric of the same field says whether it is money.
  const { of } = base.aggregate;
  if (isPerEach(base.aggregate)) return formatOf(of, known);
  const other = known.metrics.find(
    ({ is, format }) =>
      format &&
      'aggregate' in is &&
      !is.aggregate.what.startsWith('count') &&
      same(is.aggregate.of, of),
  );
  return other?.format;
}

/** The first way to take a field or a table together, which a menu can change. */
export function firstOf(pick: { field: string } | { rows: string }, tables: TableShape[]): Expr {
  if ('rows' in pick) return { aggregate: { what: 'count', of: { name: pick.rows } } };
  const { field } = pick;
  switch (sortOfField(field, tables)) {
    case 'number':
      return { aggregate: { what: 'sum', of: { field } } };
    case 'date':
      return { aggregate: { what: 'max', of: { field } } };
    case 'bool': {
      const { table } = splitField(field);
      return { aggregate: { what: 'count', of: { name: table }, where: { field } } };
    }
    default:
      return { aggregate: { what: 'countunique', of: { field } } };
  }
}

/** Words of the language, which cannot be the name of a metric. */
const TAKEN =
  /^(and|or|not|in|between|is|blank|contains|starts|with|where|at|over|of|share|all|total|true|false|by|ago|to|table|link|check|calendar|season|up|input|scenario)$/i;

/** A name for the line that no other metric or table has. */
export function freeName(label: string, known: Known): string {
  const name = plainName(label);
  const used = (one: string) =>
    TAKEN.test(one) || !!namedOf(one, known) || known.tables.some((t) => alike(t.name, one));
  if (!used(name)) return name;
  let n = 2;
  while (used(`${name}_${n}`)) n += 1;
  return `${name}_${n}`;
}

/** The words of a label as the name of a line. */
export function plainName(label: string): string {
  const words = label
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .match(/[\p{L}\p{N}]+/gu);
  const name = (words ?? ['metric']).slice(0, 5).join('_');
  return /^\p{N}/u.test(name) ? `m_${name}` : name;
}

/** A name that no field of a table has yet: `Revenue 2`. */
export function freeField(name: string, table: string, known: Known): string {
  const own = known.tables.find((one) => alike(one.name, table))?.columns ?? [];
  let n = 1;
  let free = name;
  while (own.some((one) => alike(one.name, free))) free = `${name} ${(n += 1)}`;
  return free;
}

/** A label that no other metric has. */
function freeLabel(label: string, known: Known): string {
  const used = (one: string) => known.metrics.some((m) => alike(metricLabel(m), one));
  let n = 1;
  let free = label;
  while (used(free)) free = `${label} ${(n += 1)}`;
  return free;
}

export function newMetric(is: Expr, known: Known): Metric {
  const label = freeLabel(labelOf(is, known), known);
  const format = formatOf(is, known);
  return { name: freeName(label, known), is, label, ...(format && { format }) };
}

/** The metric with another formula. Its name and its look go along while they are still the ones it got by itself. */
export function withFormula(metric: Metric, is: Expr, known: Known): Metric {
  const others = { ...known, metrics: known.metrics.filter((m) => !alike(m.name, metric.name)) };
  const own = (x: Expr) => freeLabel(labelOf(x, others), others);
  const { label, format, ...rest } = metric;
  const nextLabel = label === own(metric.is) ? own(is) : label;
  // Without another metric to go by, money stays money, unless it is counted now.
  const base = stepsOf(is).base;
  const isCounted = 'aggregate' in base && base.aggregate.what.startsWith('count');
  const kept = format?.kind === 'currency' && !isCounted ? format : undefined;
  const nextFormat = same(format, formatOf(metric.is, known))
    ? (formatOf(is, known) ?? kept)
    : format;
  return {
    ...rest,
    is,
    ...(nextLabel !== undefined && { label: nextLabel }),
    ...(nextFormat && { format: nextFormat }),
  };
}

/** The fields of the tables, as the language writes them. */
export const fieldsOf = (tables: TableShape[]): string[] =>
  tables.flatMap((t) => t.columns.map((c) => joinField(t.name, c.name)));
